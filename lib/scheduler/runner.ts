import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  publishingJobs,
  pinterestPins,
  pinAssets,
  settings,
} from '@/db/schema';
import { publishPinToPinterest } from '@/lib/integrations/pinterest';
import { getAppUrl } from '@/lib/oauth';
import { newId } from '@/lib/security/crypto';

export interface SchedulerTickReport {
  checkedAt: string;
  timezone: string;
  dailyLimit: number;
  publishedToday: number;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  details: Array<{ jobId: string; pinId: string; status: string; message: string }>;
}

/**
 * Platform-independent persistent scheduler tick.
 * Designed to be triggered by external cron services (GitHub Actions, Vercel Cron,
 * Cloudflare Workers Cron, or manual operator trigger) via POST /api/scheduler/tick.
 */
export async function runSchedulerTick(): Promise<SchedulerTickReport> {
  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  let dailyLimit = 15;
  let defaultTimezone = 'Asia/Karachi';
  const globalRow = db.select().from(settings).where(eq(settings.key, 'automation_global')).get();
  if (globalRow) {
    try {
      const parsed = JSON.parse(globalRow.valueJson) as {
        dailyPinLimit?: number;
        timezone?: string;
      };
      if (parsed.dailyPinLimit) dailyLimit = parsed.dailyPinLimit;
      if (parsed.timezone) defaultTimezone = parsed.timezone;
    } catch {
      // use defaults
    }
  }

  // Count pins already published in the last 24h
  const dayAgoIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const allPins = db.select().from(pinterestPins).all();
  let publishedToday = allPins.filter(
    (p) => p.status === 'published' && p.publishedAt && p.publishedAt >= dayAgoIso,
  ).length;

  const queuedJobs = db
    .select()
    .from(publishingJobs)
    .where(eq(publishingJobs.status, 'queued'))
    .all()
    .filter((j) => j.scheduledFor <= nowIso);

  const report: SchedulerTickReport = {
    checkedAt: nowIso,
    timezone: defaultTimezone,
    dailyLimit,
    publishedToday,
    processed: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    details: [],
  };

  for (const job of queuedJobs) {
    if (publishedToday >= dailyLimit) {
      report.skipped++;
      report.details.push({
        jobId: job.id,
        pinId: job.pinId,
        status: 'skipped',
        message: `Daily pin limit (${dailyLimit}) reached; deferred to next tick.`,
      });
      continue;
    }

    const pin = db.select().from(pinterestPins).where(eq(pinterestPins.id, job.pinId)).get();
    if (!pin) {
      db.update(publishingJobs)
        .set({ status: 'failed', lastError: 'Referenced pin missing', updatedAt: nowIso })
        .where(eq(publishingJobs.id, job.id))
        .run();
      report.failed++;
      continue;
    }

    // Duplicate & minimum interval check
    const recentSameHash = allPins.find(
      (p) =>
        p.id !== pin.id &&
        p.contentHash === pin.contentHash &&
        p.status === 'published' &&
        p.publishedAt &&
        now.getTime() - new Date(p.publishedAt).getTime() < (job.minIntervalMinutes || 180) * 60_000,
    );
    if (recentSameHash) {
      report.skipped++;
      report.details.push({
        jobId: job.id,
        pinId: job.pinId,
        status: 'skipped',
        message: `Skipped duplicate content within minimum interval (${job.minIntervalMinutes} min).`,
      });
      continue;
    }

    if (!job.accountId || !job.boardId) {
      const errMsg =
        'Cannot publish: no connected Pinterest account and board assigned to this publishing job.';
      db.update(publishingJobs)
        .set({
          status: 'failed',
          attempts: job.attempts + 1,
          lastError: errMsg,
          executedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(publishingJobs.id, job.id))
        .run();
      report.processed++;
      report.failed++;
      report.details.push({ jobId: job.id, pinId: job.pinId, status: 'failed', message: errMsg });
      continue;
    }

    report.processed++;
    const asset = pin.assetId
      ? db.select().from(pinAssets).where(eq(pinAssets.id, pin.assetId)).get()
      : undefined;
    const publicAssetUrl = asset ? `${getAppUrl()}/api/assets/${asset.filename}` : undefined;

    try {
      const pubRes = await publishPinToPinterest({
        pinId: pin.id,
        accountId: job.accountId,
        boardId: job.boardId,
        imageUrl: publicAssetUrl,
      });

      db.update(publishingJobs)
        .set({
          status: 'completed',
          attempts: job.attempts + 1,
          lastError: null,
          executedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(publishingJobs.id, job.id))
        .run();

      // Create next recurring job if configured
      if (job.recurrenceRule === 'daily' || job.recurrenceRule === 'weekly') {
        const deltaMs =
          job.recurrenceRule === 'daily' ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
        db.insert(publishingJobs)
          .values({
            id: newId('job'),
            pinId: job.pinId,
            accountId: job.accountId,
            boardId: job.boardId,
            scheduledFor: new Date(new Date(job.scheduledFor).getTime() + deltaMs).toISOString(),
            timezone: job.timezone,
            recurrenceRule: job.recurrenceRule,
            minIntervalMinutes: job.minIntervalMinutes,
            status: 'queued',
            attempts: 0,
            maxAttempts: job.maxAttempts,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .run();
      }

      publishedToday++;
      report.succeeded++;
      report.details.push({
        jobId: job.id,
        pinId: job.pinId,
        status: 'completed',
        message: `Published live to Pinterest (Pin ID: ${pubRes.externalPinId})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const nextAttempts = job.attempts + 1;
      const terminal = nextAttempts >= (job.maxAttempts || 3);
      db.update(publishingJobs)
        .set({
          status: terminal ? 'failed' : 'queued',
          attempts: nextAttempts,
          lastError: msg,
          scheduledFor: terminal
            ? job.scheduledFor
            : new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
          executedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(eq(publishingJobs.id, job.id))
        .run();

      report.failed++;
      report.details.push({
        jobId: job.id,
        pinId: job.pinId,
        status: terminal ? 'failed' : 'retry_scheduled',
        message: msg,
      });
    }
  }

  return report;
}
