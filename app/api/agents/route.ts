import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { agentConfigurations, agentExecutionLogs } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { runAgentTask } from '@/lib/agents/orchestrator';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const agents = db.select().from(agentConfigurations).all();
  const logs = db
    .select()
    .from(agentExecutionLogs)
    .orderBy(desc(agentExecutionLogs.createdAt))
    .limit(35)
    .all();

  return NextResponse.json({
    agents: agents.map((a) => ({
      ...a,
      skillIds: JSON.parse(a.skillIdsJson || '[]'),
      mcpToolIds: JSON.parse(a.mcpToolIdsJson || '[]'),
      permissions: JSON.parse(a.permissionsJson || '{}'),
      memory: JSON.parse(a.memoryJson || '[]'),
    })),
    logs: logs.map((l) => ({
      ...l,
      input: JSON.parse(l.inputJson || '{}'),
      output: JSON.parse(l.outputJson || '{}'),
      toolCalls: JSON.parse(l.toolCallsJson || '[]'),
    })),
  });
}

export async function PUT(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    id: string;
    providerId?: string;
    modelIdentifier?: string;
    systemPrompt?: string;
    skillIds?: string[];
    mcpToolIds?: string[];
    permissions?: Record<string, boolean>;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    enabled?: boolean;
  };
  if (!body.id) return NextResponse.json({ error: 'Agent id is required' }, { status: 400 });

  const db = getDb();
  const existing = db
    .select()
    .from(agentConfigurations)
    .where(eq(agentConfigurations.id, body.id))
    .get();
  if (!existing) return NextResponse.json({ error: 'Agent not found' }, { status: 404 });

  db.update(agentConfigurations)
    .set({
      providerId: body.providerId ?? existing.providerId,
      modelIdentifier: body.modelIdentifier ?? existing.modelIdentifier,
      systemPrompt: body.systemPrompt ?? existing.systemPrompt,
      skillIdsJson: body.skillIds ? JSON.stringify(body.skillIds) : existing.skillIdsJson,
      mcpToolIdsJson: body.mcpToolIds ? JSON.stringify(body.mcpToolIds) : existing.mcpToolIdsJson,
      permissionsJson: body.permissions
        ? JSON.stringify(body.permissions)
        : existing.permissionsJson,
      temperature: body.temperature ?? existing.temperature,
      maxTokens: body.maxTokens ?? existing.maxTokens,
      timeoutMs: body.timeoutMs ?? existing.timeoutMs,
      enabled: body.enabled ?? existing.enabled,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(agentConfigurations.id, body.id))
    .run();

  writeAuditLog({
    userId: auth.user.id,
    action: 'agent.update',
    resourceType: 'agent',
    resourceId: body.id,
  });

  return NextResponse.json({ ok: true });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    agentSlug: string;
    task: string;
    context?: Record<string, unknown>;
    delegateToSlug?: string;
  };
  if (!body.agentSlug || !body.task?.trim()) {
    return NextResponse.json({ error: 'agentSlug and task are required' }, { status: 400 });
  }

  try {
    const result = await runAgentTask({
      agentSlug: body.agentSlug,
      task: body.task.trim(),
      context: body.context,
      delegateToSlug: body.delegateToSlug || undefined,
      userId: auth.user.id,
    });
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Agent execution failed' },
      { status: 400 },
    );
  }
}
