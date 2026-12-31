import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/security/auth';
import { STATE_COOKIE_NAME, createOAuthState, getRedirectUri } from '@/lib/oauth';
import { PINTEREST_AUTHORIZE_URL, PINTEREST_SCOPES } from '@/lib/integrations/pinterest';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const clientId = process.env['PINTEREST_CLIENT_ID'];
  if (!clientId) {
    return NextResponse.json(
      {
        error:
          'PINTEREST_CLIENT_ID and PINTEREST_CLIENT_SECRET are not configured in Settings > Secrets. Add your Pinterest Developer App credentials to enable OAuth.',
        redirectUri: getRedirectUri('/auth/callback'),
      },
      { status: 400 },
    );
  }

  const { state, nonce } = createOAuthState(auth.user.id);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: PINTEREST_SCOPES,
    state,
  });

  const response = NextResponse.json({
    url: `${PINTEREST_AUTHORIZE_URL}?${params.toString()}`,
    redirectUri: getRedirectUri('/auth/callback'),
  });
  response.cookies.set(STATE_COOKIE_NAME, nonce, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/auth/callback',
    maxAge: 600,
  });
  return response;
}
