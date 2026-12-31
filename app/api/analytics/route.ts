import { NextRequest, NextResponse } from 'next/server';
import { desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  analytics,
  pinterestPins,
  pinterestBoards,
  publishingJobs,
  apiUsage,
} from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { runAgentTask } from '@/lib/agents/orchestrator';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const metricRows = db.select().from(analytics).orderBy(desc(analytics.metricDate)).limit(90).all();
  const pins = db.select().from(pinterestPins).all();
  const boards = db.select().from(pinterestBoards).all();
  const jobs = db.select().from(publishingJobs).all();
  const usage = db.select().from(apiUsage).orderBy(desc(apiUsage.createdAt)).limit(100).all();

  const totalImpressions = metricRows.reduce((s, r) => s + r.impressions, 0);
  const totalSaves = metricRows.reduce((s, r) => s + r.saves, 0);
  const totalOutboundClicks = metricRows.reduce((s, r) => s + r.outboundClicks, 0);
  const avgEngagementRate =
    metricRows.length > 0
      ? Number(
          (
            metricRows.reduce((s, r) => s + r.engagementRate, 0) / metricRows.length
          ).toFixed(2),
        )
      : 0;

  return NextResponse.json({
    summary: {
      publishedPins: pins.filter((p) => p.status === 'published').length,
      scheduledPins: jobs.filter((j) => j.status === 'queued').length,
      failedPins:
        pins.filter((p) => p.status === 'failed').length +
        jobs.filter((j) => j.status === 'failed').length,
      draftPins: pins.filter((p) => p.status === 'draft' || p.status === 'approved').length,
      impressions: totalImpressions,
      saves: totalSaves,
      outboundClicks: totalOutboundClicks,
      engagementRate: avgEngagementRate,
      hasLivePinterestMetrics: metricRows.length > 0,
      aiCallsRecorded: usage.length,
    },
    dailyMetrics: metricRows,
    boards,
    recentPins: pins.slice(0, 20),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const metricRows = db.select().from(analytics).orderBy(desc(analytics.metricDate)).limit(30).all();
  const pins = db.select().from(pinterestPins).orderBy(desc(pinterestPins.createdAt)).limit(20).all();

  try {
    const result = await runAgentTask({
      agentSlug: 'optimization-agent',
      task:
        'Analyze our real recorded Pinterest pins and analytics data. Identify strongest pin formats, diagnose weak or un-published pins, recommend title/keyword improvements, and propose optimal posting frequency. Do NOT claim to have auto-modified or republished any pin.',
      context: {
        realMetricsCount: metricRows.length,
        metricsSample: metricRows.slice(0, 14),
        pinsSample: pins.map((p) => ({
          title: p.title,
          status: p.status,
          suggestedBoard: p.suggestedBoard,
          destinationUrl: p.destinationUrl,
        })),
        autoRepublishPermission: false,
      },
      userId: auth.user.id,
    });
    return NextResponse.json({ ok: true, report: result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Optimization report failed' },
      { status: 400 },
    );
  }
}
