import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { settings, users } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { isPersistentEncryptionConfigured } from '@/lib/security/crypto';
import { isPinterestOAuthConfigured } from '@/lib/integrations/pinterest';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const row = db.select().from(settings).where(eq(settings.key, 'automation_global')).get();
  const parsed = row ? JSON.parse(row.valueJson) : {};
  const teamUsers = db
    .select({ id: users.id, email: users.email, name: users.name, role: users.role, createdAt: users.createdAt })
    .from(users)
    .all();

  return NextResponse.json({
    settings: parsed,
    users: teamUsers,
    environment: {
      persistentEncryption: isPersistentEncryptionConfigured(),
      geminiEnvReady: Boolean(
        process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY',
      ),
      pinterestOAuthReady: isPinterestOAuthConfigured(),
      cronSecretConfigured: Boolean(process.env['CRON_SECRET']),
      localOllamaAllowed: process.env['ALLOW_LOCAL_OLLAMA'] === 'true',
      databaseDriver: 'sqlite (better-sqlite3 + Drizzle ORM)',
    },
  });
}

export async function PUT(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const db = getDb();
  const existing = db.select().from(settings).where(eq(settings.key, 'automation_global')).get();
  const current = existing ? (JSON.parse(existing.valueJson) as Record<string, unknown>) : {};
  const merged = { ...current, ...body };
  const now = new Date().toISOString();

  if (existing) {
    db.update(settings)
      .set({ valueJson: JSON.stringify(merged), updatedAt: now })
      .where(eq(settings.key, 'automation_global'))
      .run();
  } else {
    db.insert(settings)
      .values({ key: 'automation_global', valueJson: JSON.stringify(merged), updatedAt: now })
      .run();
  }

  writeAuditLog({
    userId: auth.user.id,
    action: 'settings.update',
    resourceType: 'settings',
    resourceId: 'automation_global',
  });

  return NextResponse.json({ settings: merged });
}
