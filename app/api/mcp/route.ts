import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { mcpServers, mcpTools } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { encryptSecret, maskSecret, newId } from '@/lib/security/crypto';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';
import { testAndDiscoverMcpServer, executeMcpTool } from '@/lib/mcp/client';

const createServerSchema = z.object({
  name: z.string().min(2).max(100),
  url: z.string().min(1).max(500),
  transport: z.enum(['streamable_http', 'sse', 'stdio']),
  authType: z.enum(['none', 'bearer', 'api_key', 'custom_header']).default('none'),
  authToken: z.string().optional(),
  headersJson: z.string().optional(),
  timeoutMs: z.number().int().min(3000).max(120000).optional(),
  retryCount: z.number().int().min(0).max(4).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const servers = db.select().from(mcpServers).all();
  const tools = db.select().from(mcpTools).all();

  const sanitized = servers.map((s) => ({
    id: s.id,
    name: s.name,
    url: s.url,
    transport: s.transport,
    authType: s.authType,
    maskedAuth: s.maskedAuth || 'None',
    headersJson: s.headersJson,
    timeoutMs: s.timeoutMs,
    retryCount: s.retryCount,
    enabled: s.enabled,
    status: s.status,
    lastConnectedAt: s.lastConnectedAt,
    lastError: s.lastError,
    tools: tools.filter((t) => t.serverId === s.id),
  }));

  return NextResponse.json({ servers: sanitized });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const parsed = createServerSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid MCP server config' },
      { status: 400 },
    );
  }
  const d = parsed.data;
  if (d.transport !== 'stdio') {
    try {
      assertSafeOutboundUrl(d.url);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Blocked URL' },
        { status: 400 },
      );
    }
  }

  const db = getDb();
  const now = new Date().toISOString();
  const id = newId('mcps');
  db.insert(mcpServers)
    .values({
      id,
      name: d.name.trim(),
      url: d.url.trim(),
      transport: d.transport,
      authType: d.authType,
      encryptedAuth: d.authToken?.trim() ? encryptSecret(d.authToken.trim()) : null,
      maskedAuth: d.authToken?.trim() ? maskSecret(d.authToken.trim()) : 'None',
      headersJson: d.headersJson || '{}',
      timeoutMs: d.timeoutMs ?? 20000,
      retryCount: d.retryCount ?? 1,
      enabled: true,
      status: 'disconnected',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  writeAuditLog({
    userId: auth.user.id,
    action: 'mcp_server.create',
    resourceType: 'mcp_server',
    resourceId: id,
    details: { name: d.name, transport: d.transport },
  });

  return NextResponse.json({ id, ok: true }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();

  if (body.action === 'discover') {
    const serverId = String(body.serverId || '');
    const res = await testAndDiscoverMcpServer(serverId, auth.user.id);
    return NextResponse.json(res, { status: res.connected ? 200 : 400 });
  }

  if (body.action === 'execute_tool') {
    try {
      const result = await executeMcpTool({
        toolId: String(body.toolId || ''),
        args: (body.args as Record<string, unknown>) || {},
        userId: auth.user.id,
        allowWrite: Boolean(body.allowWrite),
      });
      return NextResponse.json(result);
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'MCP tool execution failed' },
        { status: 400 },
      );
    }
  }

  if (body.action === 'toggle_tool') {
    const toolId = String(body.toolId || '');
    const enabled = Boolean(body.enabled);
    const permissionLevel =
      body.permissionLevel === 'write' || body.permissionLevel === 'admin'
        ? body.permissionLevel
        : 'read';
    db.update(mcpTools)
      .set({ enabled, permissionLevel })
      .where(eq(mcpTools.id, toolId))
      .run();
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Unsupported MCP action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing server id' }, { status: 400 });

  const db = getDb();
  db.delete(mcpServers).where(eq(mcpServers.id, id)).run();
  writeAuditLog({ userId: auth.user.id, action: 'mcp_server.delete', resourceType: 'mcp_server', resourceId: id });
  return NextResponse.json({ ok: true });
}
