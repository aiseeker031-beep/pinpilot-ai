import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { publishingJobs, pinterestPins } from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const jobs = db.select().from(publishingJobs).orderBy(desc(publishingJobs.scheduledFor)).all();
  const pins = db.select().from(pinterestPins).all();
  const pinMap = new Map(pins.map((p) => [p.id, p]));

  return NextResponse.json({
    jobs: jobs.map((j) => ({
      ...j,
      pinTitle: pinMap.get(j.pinId)?.title || 'Deleted Pin',
      destinationUrl: pinMap.get(j.pinId)?.destinationUrl || '',
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    pinIds?: string[];
    pinId?: string;
    accountId?: string;
    boardId?: string;
    scheduledFor?: string;
    timezone?: string;
    recurrenceRule?: 'none' | 'daily' | 'weekly';
    minIntervalMinutes?: number;
    staggerMinutes?: number;
  };

  const targetPinIds = body.pinIds?.length
    ? body.pinIds
    : body.pinId
      ? [body.pinId]
      : [];

  if (targetPinIds.length === 0) {
    return NextResponse.json({ error: 'Select at least one pin to schedule' }, { status: 400 });
  }

  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();
  const baseTime = body.scheduledFor ? new Date(body.scheduledFor) : new Date(now.getTime() + 10 * 60_000);
  const staggerMs = Math.max(0, Number(body.staggerMinutes || 60)) * 60_000;
  const createdIds: string[] = [];

  targetPinIds.forEach((pinId, idx) => {
    const id = newId('job');
    const slot = new Date(baseTime.getTime() + idx * staggerMs).toISOString();
    db.insert(publishingJobs)
      .values({
        id,
        pinId,
        accountId: body.accountId || null,
        boardId: body.boardId || null,
        scheduledFor: slot,
        timezone: body.timezone || 'Asia/Karachi',
        recurrenceRule: body.recurrenceRule || 'none',
        minIntervalMinutes: Number(body.minIntervalMinutes || 180),
        status: 'queued',
        attempts: 0,
        maxAttempts: 3,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    db.update(pinterestPins)
      .set({ status: 'scheduled', updatedAt: nowIso })
      .where(eq(pinterestPins.id, pinId))
      .run();
    createdIds.push(id);
  });

  return NextResponse.json({ ok: true, count: createdIds.length, ids: createdIds }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as { id: string; action: 'cancel' | 'retry' };
  const db = getDb();
  const now = new Date().toISOString();

  if (body.action === 'cancel') {
    db.update(publishingJobs)
      .set({ status: 'cancelled', updatedAt: now })
      .where(eq(publishingJobs.id, body.id))
      .run();
    return NextResponse.json({ ok: true });
  }
  if (body.action === 'retry') {
    db.update(publishingJobs)
      .set({ status: 'queued', attempts: 0, lastError: null, scheduledFor: now, updatedAt: now })
      .where(eq(publishingJobs.id, body.id))
      .run();
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Unsupported scheduler action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing job id' }, { status: 400 });
  const db = getDb();
  db.delete(publishingJobs).where(eq(publishingJobs.id, id)).run();
  return NextResponse.json({ ok: true });
}
