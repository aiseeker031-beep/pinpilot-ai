import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { websites, wordpressConnections, products } from '@/db/schema';
import { decryptSecret, newId, sha256Hex } from '@/lib/security/crypto';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';

function buildWpAuthHeaders(conn: typeof wordpressConnections.$inferSelect): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': 'PinPilot-AI/1.0',
  };

  try {
    const custom = JSON.parse(conn.customHeadersJson || '{}') as Record<string, string>;
    Object.assign(headers, custom);
  } catch {
    // ignore malformed custom headers
  }

  const secret = decryptSecret(conn.encryptedAppPassword);
  if (secret) {
    if (conn.authType === 'application_password' && conn.username) {
      headers['Authorization'] = `Basic ${Buffer.from(`${conn.username}:${secret}`).toString('base64')}`;
    } else if (conn.authType === 'bearer') {
      headers['Authorization'] = `Bearer ${secret}`;
    }
  }
  return headers;
}

export function stripHtmlTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#8217;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes Jaccard token similarity (0..1) for local duplicate content detection.
 */
export function computeTextSimilarity(textA: string, textB: string): number {
  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3),
    );
  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export async function testWordPressConnection(websiteId: string) {
  const db = getDb();
  const site = db.select().from(websites).where(eq(websites.id, websiteId)).get();
  if (!site) throw new Error('Website not found');

  const conn = db
    .select()
    .from(wordpressConnections)
    .where(eq(wordpressConnections.websiteId, websiteId))
    .get();
  const baseUrl = (conn?.restBaseUrl || `${site.url.replace(/\/+$/, '')}/wp-json/wp/v2`).replace(
    /\/+$/,
    '',
  );

  assertSafeOutboundUrl(baseUrl);
  const headers = conn ? buildWpAuthHeaders(conn) : { Accept: 'application/json' };
  const now = new Date().toISOString();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${baseUrl}/posts?per_page=1`, {
      headers,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const msg = `WordPress REST API returned HTTP ${res.status}`;
      if (conn) {
        db.update(wordpressConnections)
          .set({ status: 'error', lastTestedAt: now, lastError: msg, updatedAt: now })
          .where(eq(wordpressConnections.id, conn.id))
          .run();
      }
      return { connected: false, error: msg, restBaseUrl: baseUrl };
    }

    const totalPosts = Number(res.headers.get('x-wp-total') || '0');
    if (conn) {
      db.update(wordpressConnections)
        .set({ status: 'connected', lastTestedAt: now, lastError: null, updatedAt: now })
        .where(eq(wordpressConnections.id, conn.id))
        .run();
    }
    db.update(websites)
      .set({ status: 'connected', updatedAt: now })
      .where(eq(websites.id, websiteId))
      .run();

    return { connected: true, totalPosts, restBaseUrl: baseUrl };
  } catch (err) {
    clearTimeout(timer);
    const msg = err instanceof Error ? err.message : String(err);
    if (conn) {
      db.update(wordpressConnections)
        .set({ status: 'error', lastTestedAt: now, lastError: msg, updatedAt: now })
        .where(eq(wordpressConnections.id, conn.id))
        .run();
    }
    return { connected: false, error: msg, restBaseUrl: baseUrl };
  }
}

export async function discoverWebsiteContent(websiteId: string) {
  const db = getDb();
  const site = db.select().from(websites).where(eq(websites.id, websiteId)).get();
  if (!site) throw new Error('Website not found');

  const conn = db
    .select()
    .from(wordpressConnections)
    .where(eq(wordpressConnections.websiteId, websiteId))
    .get();
  const cleanSiteUrl = site.url.replace(/\/+$/, '');
  assertSafeOutboundUrl(cleanSiteUrl);

  const now = new Date().toISOString();
  const discovered: Array<{
    externalId: string;
    itemType: string;
    title: string;
    slug: string;
    url: string;
    description: string;
    imageUrl: string;
  }> = [];

  // 1. Try WordPress REST posts & WooCommerce public store products
  const restBase = (conn?.restBaseUrl || `${cleanSiteUrl}/wp-json/wp/v2`).replace(/\/+$/, '');
  const headers = conn ? buildWpAuthHeaders(conn) : { Accept: 'application/json' };

  try {
    assertSafeOutboundUrl(restBase);
    const postsRes = await fetch(`${restBase}/posts?per_page=15&_embed`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (postsRes.ok) {
      const posts = (await postsRes.json()) as Array<{
        id: number;
        slug?: string;
        link?: string;
        title?: { rendered?: string };
        excerpt?: { rendered?: string };
        _embedded?: { 'wp:featuredmedia'?: Array<{ source_url?: string }> };
      }>;
      for (const p of posts) {
        discovered.push({
          externalId: String(p.id),
          itemType: 'post',
          title: stripHtmlTags(p.title?.rendered || 'Untitled Post'),
          slug: p.slug || '',
          url: p.link || cleanSiteUrl,
          description: stripHtmlTags(p.excerpt?.rendered || '').slice(0, 500),
          imageUrl: p._embedded?.['wp:featuredmedia']?.[0]?.source_url || '',
        });
      }
    }
  } catch {
    // Site may not be WordPress — fall through to RSS/Sitemap
  }

  // 2. Try RSS feed if configured or default /feed/
  const rssCandidate = site.rssUrl?.trim() || `${cleanSiteUrl}/feed/`;
  if (discovered.length === 0) {
    try {
      assertSafeOutboundUrl(rssCandidate);
      const rssRes = await fetch(rssCandidate, { signal: AbortSignal.timeout(10000) });
      if (rssRes.ok) {
        const xml = await rssRes.text();
        const itemMatches = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
        for (const block of itemMatches.slice(0, 15)) {
          const title = stripHtmlTags(
            (block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(
              /<!\[CDATA\[|\]\]>/g,
              '',
            ),
          );
          const link = (block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '').trim();
          const desc = stripHtmlTags(
            (block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] || '').replace(
              /<!\[CDATA\[|\]\]>/g,
              '',
            ),
          ).slice(0, 400);
          if (title && link) {
            discovered.push({
              externalId: sha256Hex(link).slice(0, 16),
              itemType: 'rss_item',
              title,
              slug: '',
              url: link,
              description: desc,
              imageUrl: '',
            });
          }
        }
      }
    } catch {
      // ignore unreachable RSS
    }
  }

  // 3. Try Sitemap XML if still empty
  const sitemapCandidate = site.sitemapUrl?.trim() || `${cleanSiteUrl}/sitemap.xml`;
  if (discovered.length === 0) {
    try {
      assertSafeOutboundUrl(sitemapCandidate);
      const smRes = await fetch(sitemapCandidate, { signal: AbortSignal.timeout(10000) });
      if (smRes.ok) {
        const xml = await smRes.text();
        const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/gi)).map((m) => m[1].trim());
        for (const loc of locs.slice(0, 20)) {
          const slug = loc.replace(/\/+$/, '').split('/').pop() || 'page';
          discovered.push({
            externalId: sha256Hex(loc).slice(0, 16),
            itemType: 'page',
            title: slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            slug,
            url: loc,
            description: `Discovered via sitemap (${sitemapCandidate})`,
            imageUrl: '',
          });
        }
      }
    } catch {
      // ignore unreachable sitemap
    }
  }

  let inserted = 0;
  let duplicatesSkipped = 0;
  const existingHashes = new Set(
    db
      .select({ h: products.contentHash })
      .from(products)
      .where(eq(products.websiteId, websiteId))
      .all()
      .map((r) => r.h),
  );

  for (const item of discovered) {
    const hash = sha256Hex(`${item.url}|${item.title}`);
    if (existingHashes.has(hash)) {
      duplicatesSkipped++;
      continue;
    }
    db.insert(products)
      .values({
        id: newId('prod'),
        websiteId,
        externalId: item.externalId,
        itemType: item.itemType,
        title: item.title,
        slug: item.slug,
        url: item.url,
        description: item.description,
        price: '',
        imageUrl: item.imageUrl,
        categoriesJson: '[]',
        tagsJson: '[]',
        contentHash: hash,
        seoMetaJson: '{}',
        syncedAt: now,
      })
      .run();
    existingHashes.add(hash);
    inserted++;
  }

  db.update(websites)
    .set({ lastSyncedAt: now, updatedAt: now })
    .where(eq(websites.id, websiteId))
    .run();

  return {
    discoveredCount: discovered.length,
    inserted,
    duplicatesSkipped,
  };
}

export async function publishArticleToWordPress(params: {
  websiteId: string;
  title: string;
  contentHtml: string;
  excerpt?: string;
  status: 'draft' | 'publish';
}) {
  const db = getDb();
  const conn = db
    .select()
    .from(wordpressConnections)
    .where(eq(wordpressConnections.websiteId, params.websiteId))
    .get();
  if (!conn) {
    throw new Error(
      'No WordPress REST API connection configured for this website. Configure Application Password credentials in Websites & WordPress.',
    );
  }
  const restBase = conn.restBaseUrl.replace(/\/+$/, '');
  assertSafeOutboundUrl(restBase);

  const res = await fetch(`${restBase}/posts`, {
    method: 'POST',
    headers: buildWpAuthHeaders(conn),
    body: JSON.stringify({
      title: params.title,
      content: params.contentHtml,
      excerpt: params.excerpt || '',
      status: params.status,
    }),
    signal: AbortSignal.timeout(20000),
  });

  const data = (await res.json()) as { id?: number; link?: string; message?: string };
  if (!res.ok || !data.id) {
    throw new Error(
      data.message || `WordPress post creation failed with HTTP ${res.status}`,
    );
  }
  return { wpPostId: String(data.id), wpPostUrl: data.link || '' };
}
