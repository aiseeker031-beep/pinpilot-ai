import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { websites, wordpressConnections, products } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { encryptSecret, maskSecret, newId, sha256Hex } from '@/lib/security/crypto';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';
import {
  discoverWebsiteContent,
  testWordPressConnection,
} from '@/lib/integrations/wordpress';

const createWebsiteSchema = z.object({
  name: z.string().min(2).max(120),
  url: z.string().url(),
  niche: z.string().max(120).optional(),
  targetAudience: z.string().max(240).optional(),
  brandVoice: z.string().max(240).optional(),
  country: z.string().max(80).optional(),
  language: z.string().max(60).optional(),
  sitemapUrl: z.string().optional(),
  rssUrl: z.string().optional(),
  wpRestBaseUrl: z.string().optional(),
  wpUsername: z.string().optional(),
  wpAppPassword: z.string().optional(),
  wpAuthType: z.enum(['application_password', 'bearer', 'custom_header', 'public']).optional(),
});

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const siteList = db.select().from(websites).orderBy(desc(websites.createdAt)).all();
  const wpList = db.select().from(wordpressConnections).all();
  const prodList = db.select().from(products).orderBy(desc(products.syncedAt)).all();

  return NextResponse.json({
    websites: siteList.map((site) => {
      const wp = wpList.find((c) => c.websiteId === site.id);
      return {
        ...site,
        wordpress: wp
          ? {
              id: wp.id,
              restBaseUrl: wp.restBaseUrl,
              username: wp.username,
              maskedAppPassword: wp.maskedAppPassword || 'None',
              authType: wp.authType,
              status: wp.status,
              lastTestedAt: wp.lastTestedAt,
              lastError: wp.lastError,
            }
          : null,
        indexedItems: prodList.filter((p) => p.websiteId === site.id),
      };
    }),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const parsed = createWebsiteSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid website payload' },
      { status: 400 },
    );
  }
  const d = parsed.data;
  try {
    assertSafeOutboundUrl(d.url);
    if (d.wpRestBaseUrl?.trim()) assertSafeOutboundUrl(d.wpRestBaseUrl);
    if (d.sitemapUrl?.trim()) assertSafeOutboundUrl(d.sitemapUrl);
    if (d.rssUrl?.trim()) assertSafeOutboundUrl(d.rssUrl);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Blocked URL' },
      { status: 400 },
    );
  }

  const db = getDb();
  const now = new Date().toISOString();
  const websiteId = newId('site');

  db.insert(websites)
    .values({
      id: websiteId,
      name: d.name.trim(),
      url: d.url.trim().replace(/\/+$/, ''),
      niche: d.niche?.trim() || '',
      targetAudience: d.targetAudience?.trim() || '',
      brandVoice: d.brandVoice?.trim() || 'Helpful, clear, practical',
      country: d.country?.trim() || 'United States',
      language: d.language?.trim() || 'English',
      sitemapUrl: d.sitemapUrl?.trim() || '',
      rssUrl: d.rssUrl?.trim() || '',
      status: 'configured',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const restBase =
    d.wpRestBaseUrl?.trim() || `${d.url.trim().replace(/\/+$/, '')}/wp-json/wp/v2`;
  db.insert(wordpressConnections)
    .values({
      id: newId('wp'),
      websiteId,
      restBaseUrl: restBase,
      username: d.wpUsername?.trim() || '',
      encryptedAppPassword: d.wpAppPassword?.trim()
        ? encryptSecret(d.wpAppPassword.trim())
        : null,
      maskedAppPassword: d.wpAppPassword?.trim() ? maskSecret(d.wpAppPassword.trim()) : 'None',
      authType: d.wpAuthType || (d.wpAppPassword ? 'application_password' : 'public'),
      customHeadersJson: '{}',
      status: 'untested',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  writeAuditLog({
    userId: auth.user.id,
    action: 'website.create',
    resourceType: 'website',
    resourceId: websiteId,
    details: { name: d.name, url: d.url },
  });

  return NextResponse.json({ id: websiteId, ok: true }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const websiteId = String(body.websiteId || '');
  const db = getDb();

  if (body.action === 'test_wp') {
    const res = await testWordPressConnection(websiteId);
    return NextResponse.json(res, { status: res.connected ? 200 : 400 });
  }

  if (body.action === 'discover') {
    try {
      const res = await discoverWebsiteContent(websiteId);
      return NextResponse.json({ ok: true, ...res });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Discovery failed' },
        { status: 400 },
      );
    }
  }

  if (body.action === 'add_product') {
    const title = String(body.title || '').trim();
    const url = String(body.url || '').trim();
    if (!websiteId || !title || !url) {
      return NextResponse.json({ error: 'websiteId, title, and url are required' }, { status: 400 });
    }
    try {
      assertSafeOutboundUrl(url);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Invalid product URL' },
        { status: 400 },
      );
    }
    const now = new Date().toISOString();
    const id = newId('prod');
    db.insert(products)
      .values({
        id,
        websiteId,
        externalId: '',
        itemType: 'product',
        title,
        slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        url,
        description: String(body.description || '').trim(),
        price: String(body.price || '').trim(),
        imageUrl: String(body.imageUrl || '').trim(),
        categoriesJson: JSON.stringify(body.categories || []),
        tagsJson: JSON.stringify(body.tags || []),
        contentHash: sha256Hex(`${url}|${title}`),
        seoMetaJson: '{}',
        syncedAt: now,
      })
      .run();
    return NextResponse.json({ id, ok: true }, { status: 201 });
  }

  return NextResponse.json({ error: 'Unsupported website action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing website id' }, { status: 400 });
  const db = getDb();
  db.delete(websites).where(eq(websites.id, id)).run();
  return NextResponse.json({ ok: true });
}
