import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import {
  pinterestAccounts,
  pinterestBoards,
  pinterestPins,
  pinAssets,
} from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { encryptSecret, newId, sha256Hex } from '@/lib/security/crypto';
import { getAppUrl, getRedirectUri } from '@/lib/oauth';
import {
  createPinterestBoard,
  fetchPinterestUserProfile,
  isPinterestOAuthConfigured,
  publishPinToPinterest,
  syncPinterestAccountAnalytics,
  syncPinterestBoards,
} from '@/lib/integrations/pinterest';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const accounts = db.select().from(pinterestAccounts).orderBy(desc(pinterestAccounts.createdAt)).all();
  const boards = db.select().from(pinterestBoards).all();
  const pins = db.select().from(pinterestPins).orderBy(desc(pinterestPins.createdAt)).all();

  return NextResponse.json({
    oauthConfigured: isPinterestOAuthConfigured(),
    callbackUrl: getRedirectUri('/auth/callback'),
    accounts: accounts.map((a) => ({
      id: a.id,
      accountName: a.accountName,
      username: a.username,
      accountType: a.accountType,
      scopes: a.scopes,
      rateLimitRemaining: a.rateLimitRemaining,
      status: a.status,
      lastSyncedAt: a.lastSyncedAt,
      lastError: a.lastError,
      boards: boards.filter((b) => b.accountId === a.id),
    })),
    pins,
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();
  const now = new Date().toISOString();

  // Connect using a real Pinterest API v5 user-generated access token (verified live against /v5/user_account)
  if (body.action === 'connect_token') {
    const accessToken = String(body.accessToken || '').trim();
    if (!accessToken) {
      return NextResponse.json({ error: 'Access token is required' }, { status: 400 });
    }
    try {
      const profile = await fetchPinterestUserProfile(accessToken);
      const id = newId('pinacc');
      db.insert(pinterestAccounts)
        .values({
          id,
          userId: auth.user.id,
          accountName: profile.business_name || profile.username,
          username: profile.username,
          accountType: profile.account_type || 'BUSINESS',
          encryptedAccessToken: encryptSecret(accessToken),
          encryptedRefreshToken: null,
          scopes: 'token_direct',
          status: 'connected',
          lastSyncedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      await syncPinterestBoards(id);
      return NextResponse.json({ id, username: profile.username, ok: true }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Pinterest token verification failed' },
        { status: 400 },
      );
    }
  }

  // Create Pinterest Board via official API
  if (body.action === 'create_board') {
    try {
      const board = await createPinterestBoard(String(body.accountId || ''), {
        name: String(body.name || '').trim(),
        description: String(body.description || '').trim(),
        privacy: body.privacy === 'SECRET' ? 'SECRET' : 'PUBLIC',
      });
      return NextResponse.json({ ok: true, board }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Board creation failed' },
        { status: 400 },
      );
    }
  }

  // Create Pin record (draft)
  if (body.action === 'create_pin') {
    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    const destinationUrl = String(body.destinationUrl || '').trim();
    if (!title || !destinationUrl) {
      return NextResponse.json({ error: 'Pin title and destination URL are required' }, { status: 400 });
    }
    const id = newId('pin');
    db.insert(pinterestPins)
      .values({
        id,
        accountId: typeof body.accountId === 'string' && body.accountId ? body.accountId : null,
        boardId: typeof body.boardId === 'string' && body.boardId ? body.boardId : null,
        websiteId: typeof body.websiteId === 'string' && body.websiteId ? body.websiteId : null,
        articleId: typeof body.articleId === 'string' && body.articleId ? body.articleId : null,
        assetId: typeof body.assetId === 'string' && body.assetId ? body.assetId : null,
        title,
        description: description || title,
        altText: String(body.altText || title),
        destinationUrl,
        keywordsJson: JSON.stringify(body.keywords || []),
        suggestedBoard: String(body.suggestedBoard || ''),
        contentHash: sha256Hex(`${title}|${destinationUrl}|${now}`),
        status: 'draft',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return NextResponse.json({ id, ok: true }, { status: 201 });
  }

  return NextResponse.json({ error: 'Unsupported Pinterest POST action' }, { status: 400 });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();

  if (body.action === 'sync_boards') {
    try {
      const boards = await syncPinterestBoards(String(body.accountId || ''));
      return NextResponse.json({ ok: true, boards });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Board sync failed' },
        { status: 400 },
      );
    }
  }

  if (body.action === 'publish_now') {
    const pinId = String(body.pinId || '');
    const accountId = String(body.accountId || '');
    const boardId = String(body.boardId || '');
    const pin = db.select().from(pinterestPins).where(eq(pinterestPins.id, pinId)).get();
    if (!pin) return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    const asset = pin.assetId
      ? db.select().from(pinAssets).where(eq(pinAssets.id, pin.assetId)).get()
      : undefined;
    const imageUrl =
      typeof body.imageUrl === 'string' && body.imageUrl.trim()
        ? body.imageUrl.trim()
        : asset
          ? `${getAppUrl()}/api/assets/${asset.filename}`
          : undefined;
    try {
      const res = await publishPinToPinterest({ pinId, accountId, boardId, imageUrl });
      writeAuditLog({
        userId: auth.user.id,
        action: 'pinterest.publish_pin',
        resourceType: 'pinterest_pin',
        resourceId: pinId,
        details: { externalPinId: res.externalPinId },
      });
      return NextResponse.json({ ok: true, ...res });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Pinterest publish failed' },
        { status: 400 },
      );
    }
  }

  if (body.action === 'sync_analytics') {
    const accountId = String(body.accountId || '');
    const end = new Date().toISOString().slice(0, 10);
    const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    try {
      const res = await syncPinterestAccountAnalytics(accountId, start, end);
      return NextResponse.json({ ok: true, ...res });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Analytics sync failed' },
        { status: 400 },
      );
    }
  }

  return NextResponse.json({ error: 'Unsupported Pinterest PATCH action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const accountId = req.nextUrl.searchParams.get('accountId');
  const pinId = req.nextUrl.searchParams.get('pinId');
  const db = getDb();
  if (accountId) {
    db.delete(pinterestAccounts).where(eq(pinterestAccounts.id, accountId)).run();
    return NextResponse.json({ ok: true });
  }
  if (pinId) {
    db.delete(pinterestPins).where(eq(pinterestPins.id, pinId)).run();
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Missing accountId or pinId' }, { status: 400 });
}
