import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/security/auth';
import { runSchedulerTick } from '@/lib/scheduler/runner';

/**
 * Secured platform-independent scheduler tick endpoint.
 * Accepts either:
 *  - `X-Cron-Secret: <CRON_SECRET>` header from GitHub Actions / Vercel Cron / Cloudflare Cron
 *  - Authenticated admin/editor Bearer session from the PinPilot AI UI
 */
export async function POST(req: NextRequest) {
  const cronSecret = process.env['CRON_SECRET']?.trim();
  const providedSecret = req.headers.get('x-cron-secret')?.trim();
  const validCron = Boolean(cronSecret && providedSecret && providedSecret === cronSecret);

  if (!validCron) {
    const user = getAuthenticatedUser(req);
    if (!user || (user.role !== 'admin' && user.role !== 'editor')) {
      return NextResponse.json(
        { error: 'Unauthorized: provide valid X-Cron-Secret or operator session token' },
        { status: 401 },
      );
    }
  }

  const report = await runSchedulerTick();
  return NextResponse.json({ ok: true, report });
}
