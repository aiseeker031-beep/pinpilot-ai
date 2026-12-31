import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { pinterestAccounts, pinterestBoards, pinterestPins, analytics } from '@/db/schema';
import { decryptSecret, encryptSecret, newId } from '@/lib/security/crypto';
import { getRedirectUri } from '@/lib/oauth';

const PINTEREST_API_BASE = 'https://api.pinterest.com/v5';
export const PINTEREST_AUTHORIZE_URL = 'https://www.pinterest.com/oauth/';
export const PINTEREST_TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
export const PINTEREST_SCOPES =
  'boards:read,boards:write,pins:read,pins:write,user_accounts:read';

export function isPinterestOAuthConfigured(): boolean {
  return Boolean(
    process.env['PINTEREST_CLIENT_ID'] && process.env['PINTEREST_CLIENT_SECRET'],
  );
}

function getBasicAuthHeader(): string {
  const clientId = process.env['PINTEREST_CLIENT_ID'] || '';
  const clientSecret = process.env['PINTEREST_CLIENT_SECRET'] || '';
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

export async function exchangePinterestCode(code: string): Promise<{
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}> {
  const res = await fetch(PINTEREST_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: getBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri('/auth/callback'),
    }),
  });
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    message?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.message || data.error_description || `Pinterest token exchange failed (HTTP ${res.status})`,
    );
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_in: data.expires_in,
    scope: data.scope,
  };
}

export async function refreshPinterestToken(accountId: string): Promise<string> {
  const db = getDb();
  const account = db
    .select()
    .from(pinterestAccounts)
    .where(eq(pinterestAccounts.id, accountId))
    .get();
  if (!account) throw new Error('Pinterest account not found');

  const refreshToken = decryptSecret(account.encryptedRefreshToken);
  if (!refreshToken) {
    throw new Error('No refresh token stored for this Pinterest account. Reconnect via OAuth.');
  }

  const res = await fetch(PINTEREST_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: getBasicAuthHeader(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    message?: string;
  };
  if (!res.ok || !data.access_token) {
    const errMsg = data.message || `Pinterest token refresh failed (HTTP ${res.status})`;
    db.update(pinterestAccounts)
      .set({ status: 'expired', lastError: errMsg, updatedAt: new Date().toISOString() })
      .where(eq(pinterestAccounts.id, accountId))
      .run();
    throw new Error(errMsg);
  }

  const expiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000).toISOString()
    : null;
  db.update(pinterestAccounts)
    .set({
      encryptedAccessToken: encryptSecret(data.access_token),
      ...(data.refresh_token
        ? { encryptedRefreshToken: encryptSecret(data.refresh_token) }
        : {}),
      tokenExpiresAt: expiresAt,
      status: 'connected',
      lastError: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(pinterestAccounts.id, accountId))
    .run();

  return data.access_token;
}

async function getValidAccessToken(accountId: string): Promise<string> {
  const db = getDb();
  const account = db
    .select()
    .from(pinterestAccounts)
    .where(eq(pinterestAccounts.id, accountId))
    .get();
  if (!account) throw new Error('Pinterest account not found');
  const token = decryptSecret(account.encryptedAccessToken);
  if (!token) {
    throw new Error(
      'Pinterest account is not authenticated. Connect via OAuth or supply a valid Pinterest API access token.',
    );
  }
  if (
    account.tokenExpiresAt &&
    new Date(account.tokenExpiresAt).getTime() < Date.now() + 60_000 &&
    account.encryptedRefreshToken
  ) {
    return refreshPinterestToken(accountId);
  }
  return token;
}

export async function pinterestApiRequest<T>(
  accountId: string,
  endpointPath: string,
  init: RequestInit = {},
): Promise<T> {
  const db = getDb();
  const token = await getValidAccessToken(accountId);
  const url = `${PINTEREST_API_BASE}${endpointPath}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });

  const remainingHeader = res.headers.get('x-ratelimit-remaining');
  const rateLimitRemaining = remainingHeader ? Number(remainingHeader) : null;
  const now = new Date().toISOString();

  if (rateLimitRemaining !== null && !Number.isNaN(rateLimitRemaining)) {
    db.update(pinterestAccounts)
      .set({ rateLimitRemaining, updatedAt: now })
      .where(eq(pinterestAccounts.id, accountId))
      .run();
  }

  if (res.status === 204) {
    return {} as T;
  }

  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const errObj = data as { message?: string; code?: number };
    const errMsg = errObj.message || `Pinterest API HTTP ${res.status}`;
    db.update(pinterestAccounts)
      .set({ lastError: errMsg, updatedAt: now })
      .where(eq(pinterestAccounts.id, accountId))
      .run();
    throw new Error(`Pinterest API error (${res.status}): ${errMsg}`);
  }

  return data as T;
}

export async function fetchPinterestUserProfile(accessToken: string): Promise<{
  username: string;
  account_type: string;
  business_name?: string;
}> {
  const res = await fetch(`${PINTEREST_API_BASE}/user_account`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = (await res.json()) as {
    username?: string;
    account_type?: string;
    business_name?: string;
    message?: string;
  };
  if (!res.ok) {
    throw new Error(data.message || `Failed to fetch Pinterest user profile (HTTP ${res.status})`);
  }
  return {
    username: data.username || 'pinterest-user',
    account_type: data.account_type || 'BUSINESS',
    business_name: data.business_name,
  };
}

export async function syncPinterestBoards(accountId: string) {
  const db = getDb();
  const resp = await pinterestApiRequest<{
    items?: Array<{
      id: string;
      name: string;
      description?: string;
      privacy?: string;
      pin_count?: number;
    }>;
  }>(accountId, '/boards?page_size=100');

  const now = new Date().toISOString();
  const items = resp.items || [];

  db.delete(pinterestBoards).where(eq(pinterestBoards.accountId, accountId)).run();
  for (const b of items) {
    db.insert(pinterestBoards)
      .values({
        id: newId('brd'),
        accountId,
        externalBoardId: b.id,
        name: b.name,
        description: b.description || '',
        privacy: b.privacy || 'PUBLIC',
        pinCount: b.pin_count || 0,
        syncedAt: now,
      })
      .run();
  }

  db.update(pinterestAccounts)
    .set({ status: 'connected', lastSyncedAt: now, lastError: null, updatedAt: now })
    .where(eq(pinterestAccounts.id, accountId))
    .run();

  return db.select().from(pinterestBoards).where(eq(pinterestBoards.accountId, accountId)).all();
}

export async function createPinterestBoard(
  accountId: string,
  input: { name: string; description?: string; privacy?: 'PUBLIC' | 'SECRET' },
) {
  const created = await pinterestApiRequest<{
    id: string;
    name: string;
    description?: string;
    privacy?: string;
  }>(accountId, '/boards', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name,
      description: input.description || '',
      privacy: input.privacy || 'PUBLIC',
    }),
  });

  const db = getDb();
  const now = new Date().toISOString();
  const row = {
    id: newId('brd'),
    accountId,
    externalBoardId: created.id,
    name: created.name,
    description: created.description || '',
    privacy: created.privacy || 'PUBLIC',
    pinCount: 0,
    syncedAt: now,
  };
  db.insert(pinterestBoards).values(row).run();
  return row;
}

/**
 * Publishes a pin through the official Pinterest v5 /pins endpoint.
 * NEVER simulates success — throws the exact Pinterest API error on failure.
 */
export async function publishPinToPinterest(params: {
  pinId: string;
  accountId: string;
  boardId: string;
  imageUrl?: string;
  imageBase64?: string;
  contentType?: string;
}) {
  const db = getDb();
  const pin = db.select().from(pinterestPins).where(eq(pinterestPins.id, params.pinId)).get();
  if (!pin) throw new Error('Pin record not found');

  const board = db
    .select()
    .from(pinterestBoards)
    .where(eq(pinterestBoards.id, params.boardId))
    .get();
  if (!board) throw new Error('Selected Pinterest board not found');

  const mediaSource = params.imageUrl
    ? { source_type: 'image_url', url: params.imageUrl }
    : params.imageBase64
      ? {
          source_type: 'image_base64',
          content_type: params.contentType || 'image/png',
          data: params.imageBase64,
        }
      : null;

  if (!mediaSource) {
    throw new Error(
      'Pinterest API requires a publicly reachable image URL or PNG/JPEG base64 asset to publish a pin.',
    );
  }

  const now = new Date().toISOString();
  try {
    const result = await pinterestApiRequest<{ id: string }>(params.accountId, '/pins', {
      method: 'POST',
      body: JSON.stringify({
        board_id: board.externalBoardId,
        title: pin.title.slice(0, 100),
        description: pin.description.slice(0, 500),
        alt_text: pin.altText.slice(0, 500),
        link: pin.destinationUrl,
        media_source: mediaSource,
      }),
    });

    db.update(pinterestPins)
      .set({
        accountId: params.accountId,
        boardId: params.boardId,
        externalPinId: result.id,
        status: 'published',
        errorMessage: null,
        publishedAt: now,
        updatedAt: now,
      })
      .where(eq(pinterestPins.id, pin.id))
      .run();

    return { externalPinId: result.id, publishedAt: now };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    db.update(pinterestPins)
      .set({ status: 'failed', errorMessage: errMsg, updatedAt: now })
      .where(eq(pinterestPins.id, pin.id))
      .run();
    throw err;
  }
}

export async function syncPinterestAccountAnalytics(
  accountId: string,
  startDate: string,
  endDate: string,
) {
  const db = getDb();
  const query = new URLSearchParams({
    start_date: startDate,
    end_date: endDate,
    metric_types: 'IMPRESSION,SAVE,OUTBOUND_CLICK,ENGAGEMENT_RATE',
  });
  const data = await pinterestApiRequest<{
    all?: {
      daily_metrics?: Array<{
        date: string;
        metrics?: {
          IMPRESSION?: number;
          SAVE?: number;
          OUTBOUND_CLICK?: number;
          ENGAGEMENT_RATE?: number;
        };
      }>;
    };
  }>(accountId, `/user_account/analytics?${query.toString()}`);

  const now = new Date().toISOString();
  const daily = data.all?.daily_metrics || [];
  for (const day of daily) {
    const impressions = day.metrics?.IMPRESSION ?? 0;
    const saves = day.metrics?.SAVE ?? 0;
    const outboundClicks = day.metrics?.OUTBOUND_CLICK ?? 0;
    const engagementRate = day.metrics?.ENGAGEMENT_RATE ?? 0;

    db.insert(analytics)
      .values({
        id: newId('anl'),
        accountId,
        pinId: null,
        boardId: null,
        metricDate: day.date,
        impressions,
        saves,
        outboundClicks,
        engagementRate,
        dataSource: 'pinterest_api',
        rawJson: JSON.stringify(day),
        fetchedAt: now,
      })
      .run();
  }

  return { syncedDays: daily.length };
}
