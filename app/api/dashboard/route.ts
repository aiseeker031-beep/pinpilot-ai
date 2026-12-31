import { NextRequest, NextResponse } from 'next/server';
import { desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  aiProviders,
  mcpServers,
  skills,
  prompts,
  websites,
  pinterestAccounts,
  articles,
  pinterestPins,
  publishingJobs,
  workflows,
  workflowExecutions,
  agentConfigurations,
} from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const providers = db.select().from(aiProviders).all();
  const servers = db.select().from(mcpServers).all();
  const skillList = db.select().from(skills).all();
  const promptList = db.select().from(prompts).all();
  const siteList = db.select().from(websites).all();
  const pinAccounts = db.select().from(pinterestAccounts).all();
  const articleList = db.select().from(articles).all();
  const pinList = db.select().from(pinterestPins).all();
  const jobList = db.select().from(publishingJobs).all();
  const wfList = db.select().from(workflows).all();
  const executions = db
    .select()
    .from(workflowExecutions)
    .orderBy(desc(workflowExecutions.startedAt))
    .limit(10)
    .all();
  const agents = db.select().from(agentConfigurations).all();

  const wfMap = new Map(wfList.map((w) => [w.id, w.name]));

  return NextResponse.json({
    counts: {
      aiProviders: providers.filter((p) => p.enabled).length,
      mcpServers: servers.length,
      skills: skillList.filter((s) => s.enabled).length,
      prompts: promptList.length,
      websites: siteList.length,
      pinterestAccounts: pinAccounts.filter((a) => a.status === 'connected').length,
      articles: articleList.length,
      pins: pinList.length,
      queuedJobs: jobList.filter((j) => j.status === 'queued').length,
      workflows: wfList.length,
      pendingApprovals: executions.filter((e) => e.status === 'waiting_approval').length,
      agents: agents.filter((a) => a.enabled).length,
    },
    recentExecutions: executions.map((e) => ({
      id: e.id,
      workflowId: e.workflowId,
      workflowName: wfMap.get(e.workflowId) || 'Workflow',
      status: e.status,
      waitingApprovalNodeKey: e.waitingApprovalNodeKey,
      startedAt: e.startedAt,
      completedAt: e.completedAt,
      error: e.error,
      stepCount: (JSON.parse(e.nodeLogsJson || '[]') as unknown[]).length,
    })),
    pendingApprovals: executions
      .filter((e) => e.status === 'waiting_approval')
      .map((e) => ({
        executionId: e.id,
        workflowId: e.workflowId,
        workflowName: wfMap.get(e.workflowId) || 'Workflow',
        nodeKey: e.waitingApprovalNodeKey,
        startedAt: e.startedAt,
      })),
  });
}
