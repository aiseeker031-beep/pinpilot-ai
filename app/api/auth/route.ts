import { NextRequest, NextResponse } from 'next/server';
import { eq, count } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { users } from '@/db/schema';
import { hashPassword, verifyPassword, newId } from '@/lib/security/crypto';
import {
  checkRateLimit,
  createUserSession,
  getAuthenticatedUser,
  getClientIp,
  revokeSession,
  writeAuditLog,
} from '@/lib/security/auth';

const authBodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('bootstrap'),
    name: z.string().min(2).max(80),
    email: z.string().email().max(120),
    password: z.string().min(8).max(128),
  }),
  z.object({
    action: z.literal('login'),
    email: z.string().email().max(120),
    password: z.string().min(1).max(128),
  }),
  z.object({
    action: z.literal('passcode_login'),
    passcode: z.string().min(1).max(128),
  }),
  z.object({
    action: z.literal('register'),
    name: z.string().min(2).max(80),
    email: z.string().email().max(120),
    password: z.string().min(8).max(128),
    role: z.enum(['admin', 'editor', 'viewer']).optional(),
  }),
  z.object({
    action: z.literal('logout'),
  }),
]);

export async function GET(req: NextRequest) {
  const db = getDb();
  const userCountRow = db.select({ value: count() }).from(users).get();
  const hasUsers = (userCountRow?.value ?? 0) > 0;
  const hasEnvPasscode = Boolean(
    process.env['PINPILOT_ADMIN_PASSCODE'] &&
      process.env['PINPILOT_ADMIN_PASSCODE'].trim().length > 0,
  );
  const currentUser = getAuthenticatedUser(req);

  return NextResponse.json({
    authenticated: Boolean(currentUser),
    user: currentUser,
    requiresSetup: !hasUsers && !hasEnvPasscode,
    hasEnvPasscode,
  });
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const limit = checkRateLimit(`auth:${ip}`, 25, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many authentication attempts. Please wait a minute.' },
      { status: 429 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
  }

  const parsed = authBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Validation failed' },
      { status: 400 },
    );
  }

  const data = parsed.data;
  const db = getDb();
  const now = new Date().toISOString();

  if (data.action === 'logout') {
    const user = getAuthenticatedUser(req);
    revokeSession(req);
    writeAuditLog({
      userId: user?.id,
      action: 'auth.logout',
      resourceType: 'session',
      ipAddress: ip,
    });
    return NextResponse.json({ ok: true });
  }

  if (data.action === 'passcode_login') {
    const envPasscode = process.env['PINPILOT_ADMIN_PASSCODE']?.trim();
    if (!envPasscode) {
      return NextResponse.json(
        { error: 'PINPILOT_ADMIN_PASSCODE is not configured on the server.' },
        { status: 400 },
      );
    }
    if (data.passcode !== envPasscode) {
      return NextResponse.json({ error: 'Invalid admin passcode' }, { status: 401 });
    }
    let admin = db.select().from(users).where(eq(users.role, 'admin')).get();
    if (!admin) {
      const id = newId('usr');
      db.insert(users)
        .values({
          id,
          email: 'admin@pinpilot.local',
          name: 'Workspace Admin',
          passwordHash: hashPassword(envPasscode),
          role: 'admin',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      admin = db.select().from(users).where(eq(users.id, id)).get()!;
    }
    const session = createUserSession(admin.id);
    writeAuditLog({ userId: admin.id, action: 'auth.passcode_login', resourceType: 'user', ipAddress: ip });
    return NextResponse.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: { id: admin.id, email: admin.email, name: admin.name, role: admin.role },
    });
  }

  if (data.action === 'bootstrap') {
    const hasEnvPasscode = Boolean(process.env['PINPILOT_ADMIN_PASSCODE']?.trim());
    const userCountRow = db.select({ value: count() }).from(users).get();
    if ((userCountRow?.value ?? 0) > 0 || hasEnvPasscode) {
      return NextResponse.json(
        { error: 'Admin setup has already been completed. Please sign in.' },
        { status: 409 },
      );
    }
    const email = data.email.trim().toLowerCase();
    const id = newId('usr');
    db.insert(users)
      .values({
        id,
        email,
        name: data.name.trim(),
        passwordHash: hashPassword(data.password),
        role: 'admin',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const session = createUserSession(id);
    writeAuditLog({
      userId: id,
      action: 'auth.bootstrap_admin',
      resourceType: 'user',
      resourceId: id,
      ipAddress: ip,
    });
    return NextResponse.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: { id, email, name: data.name.trim(), role: 'admin' },
    });
  }

  if (data.action === 'login') {
    const email = data.email.trim().toLowerCase();
    const user = db.select().from(users).where(eq(users.email, email)).get();
    if (!user || !verifyPassword(data.password, user.passwordHash)) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }
    const session = createUserSession(user.id);
    writeAuditLog({
      userId: user.id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: ip,
    });
    return NextResponse.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  }

  if (data.action === 'register') {
    const caller = getAuthenticatedUser(req);
    if (!caller || caller.role !== 'admin') {
      return NextResponse.json(
        { error: 'Only workspace administrators can create additional team accounts' },
        { status: 403 },
      );
    }
    const email = data.email.trim().toLowerCase();
    const existing = db.select().from(users).where(eq(users.email, email)).get();
    if (existing) {
      return NextResponse.json({ error: 'An account with this email already exists' }, { status: 409 });
    }
    const id = newId('usr');
    const role = data.role || 'editor';
    db.insert(users)
      .values({
        id,
        email,
        name: data.name.trim(),
        passwordHash: hashPassword(data.password),
        role,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    writeAuditLog({
      userId: caller.id,
      action: 'auth.create_user',
      resourceType: 'user',
      resourceId: id,
      details: { email, role },
      ipAddress: ip,
    });
    return NextResponse.json({
      user: { id, email, name: data.name.trim(), role },
    });
  }

  return NextResponse.json({ error: 'Unsupported auth action' }, { status: 400 });
}
