import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  workflows,
  workflowNodes,
  workflowConnections,
  workflowExecutions,
} from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';
import { computeTopologicalLayers } from '@/lib/workflows/dag';
import { executeWorkflow, resolveWorkflowApproval } from '@/lib/workflows/engine';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const wfList = db.select().from(workflows).orderBy(desc(workflows.updatedAt)).all();
  const nodes = db.select().from(workflowNodes).all();
  const connections = db.select().from(workflowConnections).all();
  const executions = db
    .select()
    .from(workflowExecutions)
    .orderBy(desc(workflowExecutions.startedAt))
    .limit(40)
    .all();

  return NextResponse.json({
    workflows: wfList.map((wf) => ({
      ...wf,
      triggerConfig: JSON.parse(wf.triggerConfigJson || '{}'),
      nodes: nodes
        .filter((n) => n.workflowId === wf.id)
        .map((n) => ({ ...n, config: JSON.parse(n.configJson || '{}') })),
      connections: connections
        .filter((c) => c.workflowId === wf.id)
        .map((c) => ({ ...c, outputMapping: JSON.parse(c.outputMappingJson || '{}') })),
    })),
    executions: executions.map((e) => ({
      ...e,
      triggerPayload: JSON.parse(e.triggerPayloadJson || '{}'),
      context: JSON.parse(e.contextJson || '{}'),
      nodeLogs: JSON.parse(e.nodeLogsJson || '[]'),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    name: string;
    description?: string;
    triggerType?: string;
    triggerConfig?: Record<string, unknown>;
    requireApproval?: boolean;
    scheduleCron?: string;
    websiteId?: string;
    accountId?: string;
    nodes?: Array<{
      nodeKey: string;
      type: string;
      label: string;
      config?: Record<string, unknown>;
      positionX?: number;
      positionY?: number;
      requireApproval?: boolean;
    }>;
    connections?: Array<{
      sourceNodeKey: string;
      targetNodeKey: string;
      conditionExpr?: string;
      outputMapping?: Record<string, string>;
    }>;
  };

  if (!body.name?.trim()) {
    return NextResponse.json({ error: 'Workflow name is required' }, { status: 400 });
  }

  const inputNodes =
    body.nodes && body.nodes.length > 0
      ? body.nodes
      : [
          { nodeKey: 'trigger', type: 'trigger', label: 'Manual Trigger', positionX: 40, positionY: 80 },
          {
            nodeKey: 'seo_copy',
            type: 'prompt',
            label: 'Generate SEO Pin Copy',
            config: { promptId: 'prompt_pin_seo' },
            positionX: 300,
            positionY: 80,
          },
          {
            nodeKey: 'pin_variations',
            type: 'pin_design',
            label: 'Render Pin Graphic',
            config: { variations: 1 },
            positionX: 560,
            positionY: 80,
          },
          {
            nodeKey: 'approval',
            type: 'approval',
            label: 'Operator Approval',
            requireApproval: true,
            positionX: 300,
            positionY: 220,
          },
          {
            nodeKey: 'queue_pin',
            type: 'publish_pinterest',
            label: 'Queue Pin for Publishing',
            positionX: 560,
            positionY: 220,
          },
        ];

  const inputConns: Array<{
    sourceNodeKey: string;
    targetNodeKey: string;
    conditionExpr?: string;
    outputMapping?: Record<string, string>;
  }> =
    body.connections && body.connections.length > 0
      ? body.connections
      : inputNodes.slice(0, -1).map((n, idx) => ({
          sourceNodeKey: n.nodeKey,
          targetNodeKey: inputNodes[idx + 1].nodeKey,
          conditionExpr: '',
          outputMapping: {},
        }));

  // Validate acyclic DAG before saving
  try {
    computeTopologicalLayers(inputNodes, inputConns);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid workflow graph' },
      { status: 400 },
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  const wfId = newId('wf');

  db.insert(workflows)
    .values({
      id: wfId,
      name: body.name.trim(),
      description: body.description?.trim() || '',
      triggerType: body.triggerType || 'manual',
      triggerConfigJson: JSON.stringify(body.triggerConfig || {}),
      enabled: true,
      requireApproval: body.requireApproval ?? true,
      scheduleCron: body.scheduleCron || '',
      websiteId: body.websiteId || null,
      accountId: body.accountId || null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  for (const n of inputNodes) {
    db.insert(workflowNodes)
      .values({
        id: newId('wn'),
        workflowId: wfId,
        nodeKey: n.nodeKey,
        type: n.type,
        label: n.label,
        configJson: JSON.stringify(n.config || {}),
        positionX: n.positionX ?? 0,
        positionY: n.positionY ?? 0,
        timeoutMs: 30000,
        retries: 1,
        requireApproval: Boolean(n.requireApproval),
      })
      .run();
  }

  for (const c of inputConns) {
    db.insert(workflowConnections)
      .values({
        id: newId('wc'),
        workflowId: wfId,
        sourceNodeKey: c.sourceNodeKey,
        targetNodeKey: c.targetNodeKey,
        conditionExpr: c.conditionExpr || '',
        outputMappingJson: JSON.stringify(c.outputMapping || {}),
      })
      .run();
  }

  writeAuditLog({
    userId: auth.user.id,
    action: 'workflow.create',
    resourceType: 'workflow',
    resourceId: wfId,
    details: { name: body.name, nodeCount: inputNodes.length },
  });

  return NextResponse.json({ id: wfId, ok: true }, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    id: string;
    name?: string;
    description?: string;
    enabled?: boolean;
    requireApproval?: boolean;
    scheduleCron?: string;
    nodes?: Array<{
      nodeKey: string;
      type: string;
      label: string;
      config?: Record<string, unknown>;
      positionX?: number;
      positionY?: number;
      requireApproval?: boolean;
    }>;
    connections?: Array<{
      sourceNodeKey: string;
      targetNodeKey: string;
      conditionExpr?: string;
      outputMapping?: Record<string, string>;
    }>;
  };

  const db = getDb();
  const existing = db.select().from(workflows).where(eq(workflows.id, body.id)).get();
  if (!existing) return NextResponse.json({ error: 'Workflow not found' }, { status: 404 });

  if (body.nodes && body.connections) {
    try {
      computeTopologicalLayers(body.nodes, body.connections);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid workflow graph' },
        { status: 400 },
      );
    }
  }

  const now = new Date().toISOString();
  db.update(workflows)
    .set({
      name: body.name ?? existing.name,
      description: body.description ?? existing.description,
      enabled: body.enabled ?? existing.enabled,
      requireApproval: body.requireApproval ?? existing.requireApproval,
      scheduleCron: body.scheduleCron ?? existing.scheduleCron,
      updatedAt: now,
    })
    .where(eq(workflows.id, body.id))
    .run();

  if (body.nodes) {
    db.delete(workflowNodes).where(eq(workflowNodes.workflowId, body.id)).run();
    for (const n of body.nodes) {
      db.insert(workflowNodes)
        .values({
          id: newId('wn'),
          workflowId: body.id,
          nodeKey: n.nodeKey,
          type: n.type,
          label: n.label,
          configJson: JSON.stringify(n.config || {}),
          positionX: n.positionX ?? 0,
          positionY: n.positionY ?? 0,
          timeoutMs: 30000,
          retries: 1,
          requireApproval: Boolean(n.requireApproval),
        })
        .run();
    }
  }

  if (body.connections) {
    db.delete(workflowConnections).where(eq(workflowConnections.workflowId, body.id)).run();
    for (const c of body.connections) {
      db.insert(workflowConnections)
        .values({
          id: newId('wc'),
          workflowId: body.id,
          sourceNodeKey: c.sourceNodeKey,
          targetNodeKey: c.targetNodeKey,
          conditionExpr: c.conditionExpr || '',
          outputMappingJson: JSON.stringify(c.outputMapping || {}),
        })
        .run();
    }
  }

  return NextResponse.json({ ok: true });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    action: 'execute' | 'approve' | 'reject';
    workflowId?: string;
    executionId?: string;
    triggerPayload?: Record<string, unknown>;
  };

  try {
    if (body.action === 'execute') {
      if (!body.workflowId) {
        return NextResponse.json({ error: 'workflowId is required' }, { status: 400 });
      }
      const exec = await executeWorkflow({
        workflowId: body.workflowId,
        triggerPayload: body.triggerPayload,
        userId: auth.user.id,
      });
      writeAuditLog({
        userId: auth.user.id,
        action: 'workflow.execute',
        resourceType: 'workflow_execution',
        resourceId: exec.id,
        details: { workflowId: body.workflowId, status: exec.status },
      });
      return NextResponse.json({
        ok: true,
        execution: {
          ...exec,
          nodeLogs: JSON.parse(exec.nodeLogsJson || '[]'),
          context: JSON.parse(exec.contextJson || '{}'),
        },
      });
    }

    if (body.action === 'approve' || body.action === 'reject') {
      if (!body.executionId) {
        return NextResponse.json({ error: 'executionId is required' }, { status: 400 });
      }
      const exec = await resolveWorkflowApproval({
        executionId: body.executionId,
        decision: body.action,
        userId: auth.user.id,
      });
      writeAuditLog({
        userId: auth.user.id,
        action: `workflow.${body.action}`,
        resourceType: 'workflow_execution',
        resourceId: exec.id,
      });
      return NextResponse.json({
        ok: true,
        execution: {
          ...exec,
          nodeLogs: JSON.parse(exec.nodeLogsJson || '[]'),
          context: JSON.parse(exec.contextJson || '{}'),
        },
      });
    }

    return NextResponse.json({ error: 'Unsupported workflow action' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Workflow execution failed' },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing workflow id' }, { status: 400 });
  const db = getDb();
  db.delete(workflows).where(eq(workflows.id, id)).run();
  return NextResponse.json({ ok: true });
}
