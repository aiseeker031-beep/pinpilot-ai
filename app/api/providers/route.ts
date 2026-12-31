import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { aiProviders, aiModels } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { encryptSecret, maskSecret, newId } from '@/lib/security/crypto';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';
import { discoverProviderModels, runAiCompletion } from '@/lib/ai/adapters';

const createProviderSchema = z.object({
  name: z.string().min(2).max(100),
  protocol: z.enum([
    'openai_chat',
    'openai_responses',
    'anthropic_messages',
    'google_gemini',
    'custom_http',
  ]),
  baseUrl: z.string().url(),
  apiKey: z.string().optional(),
  modelIdentifier: z.string().min(1).max(150),
  headersJson: z.string().optional(),
  bodyTemplateJson: z.string().optional(),
  responsePath: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxTokens: z.number().int().min(64).max(128000).optional(),
  topP: z.number().min(0).max(1).optional(),
  timeoutMs: z.number().int().min(2000).max(120000).optional(),
  retryCount: z.number().int().min(0).max(5).optional(),
  streaming: z.boolean().optional(),
  enabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const providers = db.select().from(aiProviders).all();
  const models = db.select().from(aiModels).all();

  // Never expose encryptedApiKey to the browser
  const sanitized = providers.map((p) => ({
    id: p.id,
    name: p.name,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    maskedApiKey: p.isSystemEnv
      ? process.env['GEMINI_API_KEY'] && process.env['GEMINI_API_KEY'] !== 'MY_GEMINI_API_KEY'
        ? 'Server Secret Active'
        : 'Not Configured in Secrets'
      : p.maskedApiKey || 'No Key Stored',
    isSystemEnv: p.isSystemEnv,
    headersJson: p.headersJson,
    bodyTemplateJson: p.bodyTemplateJson,
    responsePath: p.responsePath,
    temperature: p.temperature,
    maxTokens: p.maxTokens,
    topP: p.topP,
    timeoutMs: p.timeoutMs,
    retryCount: p.retryCount,
    streaming: p.streaming,
    enabled: p.enabled,
    isDefault: p.isDefault,
    lastTestedAt: p.lastTestedAt,
    lastStatus: p.lastStatus,
    models: models.filter((m) => m.providerId === p.id),
  }));

  return NextResponse.json({ providers: sanitized });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = await req.json();
  const parsed = createProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid provider payload' },
      { status: 400 },
    );
  }

  const d = parsed.data;
  try {
    assertSafeOutboundUrl(d.baseUrl, { allowLocalOllama: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Blocked URL' },
      { status: 400 },
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  const providerId = newId('prov');

  if (d.isDefault) {
    db.update(aiProviders).set({ isDefault: false }).run();
  }

  db.insert(aiProviders)
    .values({
      id: providerId,
      name: d.name.trim(),
      protocol: d.protocol,
      baseUrl: d.baseUrl.trim(),
      encryptedApiKey: d.apiKey?.trim() ? encryptSecret(d.apiKey.trim()) : null,
      maskedApiKey: d.apiKey?.trim() ? maskSecret(d.apiKey.trim()) : 'None',
      isSystemEnv: false,
      headersJson: d.headersJson || '{}',
      bodyTemplateJson: d.bodyTemplateJson || '{}',
      responsePath: d.responsePath || '',
      temperature: d.temperature ?? 0.7,
      maxTokens: d.maxTokens ?? 2048,
      topP: d.topP ?? 1.0,
      timeoutMs: d.timeoutMs ?? 30000,
      retryCount: d.retryCount ?? 2,
      streaming: d.streaming ?? false,
      enabled: d.enabled ?? true,
      isDefault: d.isDefault ?? false,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(aiModels)
    .values({
      id: newId('mod'),
      providerId,
      modelIdentifier: d.modelIdentifier.trim(),
      displayName: d.modelIdentifier.trim(),
      capabilitiesJson: JSON.stringify(['text', 'json']),
      isDefault: true,
      enabled: true,
      createdAt: now,
    })
    .run();

  writeAuditLog({
    userId: auth.user.id,
    action: 'ai_provider.create',
    resourceType: 'ai_provider',
    resourceId: providerId,
    details: { name: d.name, protocol: d.protocol },
  });

  return NextResponse.json({ id: providerId, ok: true }, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();
  const now = new Date().toISOString();

  // Add manual model to provider
  if (body.action === 'add_model') {
    const providerId = String(body.providerId || '');
    const modelIdentifier = String(body.modelIdentifier || '').trim();
    const displayName = String(body.displayName || modelIdentifier).trim();
    if (!providerId || !modelIdentifier) {
      return NextResponse.json({ error: 'providerId and modelIdentifier are required' }, { status: 400 });
    }
    const id = newId('mod');
    db.insert(aiModels)
      .values({
        id,
        providerId,
        modelIdentifier,
        displayName,
        capabilitiesJson: JSON.stringify(['text', 'json']),
        isDefault: Boolean(body.isDefault),
        enabled: true,
        createdAt: now,
      })
      .run();
    return NextResponse.json({ id, ok: true });
  }

  const id = String(body.id || '');
  if (!id) return NextResponse.json({ error: 'Provider id is required' }, { status: 400 });
  const existing = db.select().from(aiProviders).where(eq(aiProviders.id, id)).get();
  if (!existing) return NextResponse.json({ error: 'Provider not found' }, { status: 404 });

  if (typeof body.baseUrl === 'string' && body.baseUrl !== existing.baseUrl) {
    try {
      assertSafeOutboundUrl(body.baseUrl, { allowLocalOllama: true });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Unsafe base URL' },
        { status: 400 },
      );
    }
  }

  if (body.isDefault === true) {
    db.update(aiProviders).set({ isDefault: false }).run();
  }

  const updates: Record<string, unknown> = {
    updatedAt: now,
  };
  if (typeof body.name === 'string') updates.name = body.name.trim();
  if (typeof body.baseUrl === 'string') updates.baseUrl = body.baseUrl.trim();
  if (typeof body.protocol === 'string') updates.protocol = body.protocol;
  if (typeof body.headersJson === 'string') updates.headersJson = body.headersJson;
  if (typeof body.bodyTemplateJson === 'string') updates.bodyTemplateJson = body.bodyTemplateJson;
  if (typeof body.responsePath === 'string') updates.responsePath = body.responsePath;
  if (typeof body.temperature === 'number') updates.temperature = body.temperature;
  if (typeof body.maxTokens === 'number') updates.maxTokens = body.maxTokens;
  if (typeof body.topP === 'number') updates.topP = body.topP;
  if (typeof body.timeoutMs === 'number') updates.timeoutMs = body.timeoutMs;
  if (typeof body.retryCount === 'number') updates.retryCount = body.retryCount;
  if (typeof body.streaming === 'boolean') updates.streaming = body.streaming;
  if (typeof body.enabled === 'boolean') updates.enabled = body.enabled;
  if (typeof body.isDefault === 'boolean') updates.isDefault = body.isDefault;
  if (!existing.isSystemEnv && typeof body.apiKey === 'string' && body.apiKey.trim()) {
    updates.encryptedApiKey = encryptSecret(body.apiKey.trim());
    updates.maskedApiKey = maskSecret(body.apiKey.trim());
  }

  db.update(aiProviders).set(updates).where(eq(aiProviders.id, id)).run();
  writeAuditLog({ userId: auth.user.id, action: 'ai_provider.update', resourceType: 'ai_provider', resourceId: id });
  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    action: 'test_connection' | 'discover_models' | 'test_model';
    providerId: string;
    model?: string;
    prompt?: string;
  };
  const db = getDb();
  const now = new Date().toISOString();

  try {
    if (body.action === 'discover_models') {
      const discovered = await discoverProviderModels(body.providerId);
      const existing = db
        .select()
        .from(aiModels)
        .where(eq(aiModels.providerId, body.providerId))
        .all();
      const existingIds = new Set(existing.map((m) => m.modelIdentifier));
      let added = 0;
      for (const m of discovered.models) {
        if (!existingIds.has(m.id)) {
          db.insert(aiModels)
            .values({
              id: newId('mod'),
              providerId: body.providerId,
              modelIdentifier: m.id,
              displayName: m.name,
              capabilitiesJson: JSON.stringify(['text']),
              isDefault: false,
              enabled: true,
              createdAt: now,
            })
            .run();
          added++;
        }
      }
      return NextResponse.json({ ok: true, models: discovered.models, added, note: discovered.note });
    }

    const res = await runAiCompletion({
      providerId: body.providerId,
      model: body.model,
      prompt:
        body.action === 'test_model' && body.prompt
          ? body.prompt
          : 'Reply with exactly the single word: OPERATIONAL',
      maxTokens: 256,
    });

    db.update(aiProviders)
      .set({ lastTestedAt: now, lastStatus: 'connected', updatedAt: now })
      .where(eq(aiProviders.id, body.providerId))
      .run();

    return NextResponse.json({
      ok: true,
      response: res.text,
      model: res.model,
      protocol: res.protocol,
      durationMs: res.durationMs,
      usage: res.usage,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.update(aiProviders)
      .set({ lastTestedAt: now, lastStatus: `error: ${msg.slice(0, 120)}`, updatedAt: now })
      .where(eq(aiProviders.id, body.providerId))
      .run();
    return NextResponse.json({ ok: false, error: msg }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing provider id' }, { status: 400 });

  const db = getDb();
  const provider = db.select().from(aiProviders).where(eq(aiProviders.id, id)).get();
  if (!provider) return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
  if (provider.isSystemEnv) {
    return NextResponse.json(
      { error: 'Built-in server environment provider cannot be deleted; disable it instead.' },
      { status: 400 },
    );
  }
  db.delete(aiProviders).where(eq(aiProviders.id, id)).run();
  writeAuditLog({ userId: auth.user.id, action: 'ai_provider.delete', resourceType: 'ai_provider', resourceId: id });
  return NextResponse.json({ ok: true });
}
