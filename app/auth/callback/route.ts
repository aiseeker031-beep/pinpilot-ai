import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { pinterestAccounts } from '@/db/schema';
import { encryptSecret, newId } from '@/lib/security/crypto';
import {
  STATE_COOKIE_NAME,
  consumeOAuthState,
  renderOAuthCallbackHtml,
} from '@/lib/oauth';
import {
  exchangePinterestCode,
  fetchPinterestUserProfile,
  syncPinterestBoards,
} from '@/lib/integrations/pinterest';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code') ?? undefined;
  const state = request.nextUrl.searchParams.get('state') ?? undefined;
  const error = request.nextUrl.searchParams.get('error') ?? undefined;
  const stateNonce = request.cookies.get(STATE_COOKIE_NAME)?.value;

  const clearStateCookie = (resp: NextResponse) => {
    resp.cookies.set(STATE_COOKIE_NAME, '', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/auth/callback',
      maxAge: 0,
    });
    return resp;
  };

  const stateCheck = consumeOAuthState(state, stateNonce);
  if (error || !code || !stateCheck.valid) {
    return clearStateCookie(
      new NextResponse(
        renderOAuthCallbackHtml(false, error || 'Invalid or expired Pinterest OAuth state'),
        {
          status: 400,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        },
      ),
    );
  }

  try {
    const tokenData = await exchangePinterestCode(code);
    const profile = await fetchPinterestUserProfile(tokenData.access_token);
    const db = getDb();
    const now = new Date().toISOString();
    const accountId = newId('pinacc');

    db.insert(pinterestAccounts)
      .values({
        id: accountId,
        userId: stateCheck.userId ?? null,
        accountName: profile.business_name || profile.username,
        username: profile.username,
        accountType: profile.account_type || 'BUSINESS',
        encryptedAccessToken: encryptSecret(tokenData.access_token),
        encryptedRefreshToken: tokenData.refresh_token
          ? encryptSecret(tokenData.refresh_token)
          : null,
        tokenExpiresAt: tokenData.expires_in
          ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
          : null,
        scopes: tokenData.scope || '',
        status: 'connected',
        lastSyncedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    try {
      await syncPinterestBoards(accountId);
    } catch {
      // Board sync can be retried from the dashboard
    }

    return clearStateCookie(
      new NextResponse(renderOAuthCallbackHtml(true), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Pinterest token exchange failed';
    return clearStateCookie(
      new NextResponse(renderOAuthCallbackHtml(false, msg), {
        status: 500,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );
  }
}
