import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { pinDesigns, pinAssets, pinterestPins } from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { newId, sha256Hex } from '@/lib/security/crypto';
import { renderAndSavePinTemplateAsset } from '@/lib/pins/renderer';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const designs = db.select().from(pinDesigns).orderBy(desc(pinDesigns.createdAt)).all();
  const assets = db.select().from(pinAssets).orderBy(desc(pinAssets.createdAt)).all();
  const pins = db.select().from(pinterestPins).orderBy(desc(pinterestPins.createdAt)).all();

  return NextResponse.json({
    designs,
    assets: assets.map((a) => ({
      ...a,
      url: `/api/assets/${a.filename}`,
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

  if (body.action === 'create_template') {
    const name = String(body.name || '').trim();
    if (!name) return NextResponse.json({ error: 'Template name is required' }, { status: 400 });
    const id = newId('design');
    db.insert(pinDesigns)
      .values({
        id,
        name,
        width: Number(body.width || 1000),
        height: Number(body.height || 1500),
        backgroundColor: String(body.backgroundColor || '#FFFFFF'),
        accentColor: String(body.accentColor || '#C81E3A'),
        textColor: String(body.textColor || '#0F172A'),
        fontFamily: String(body.fontFamily || 'Plus Jakarta Sans'),
        layoutType: String(body.layoutType || 'editorial_split'),
        overlayOpacity: Number(body.overlayOpacity ?? 0.35),
        showLogo: Boolean(body.showLogo ?? true),
        showUrl: Boolean(body.showUrl ?? true),
        ctaText: String(body.ctaText || 'Read the full guide'),
        configJson: '{}',
        isDefault: false,
        createdAt: now,
      })
      .run();
    return NextResponse.json({ id, ok: true }, { status: 201 });
  }

  if (body.action === 'generate_pin') {
    const headline = String(body.headline || '').trim();
    const destinationUrl = String(body.destinationUrl || 'https://example.com').trim();
    if (!headline) {
      return NextResponse.json({ error: 'Pin headline is required' }, { status: 400 });
    }

    const designId = String(body.designId || '');
    const allDesigns = db.select().from(pinDesigns).all();
    const chosenDesign =
      allDesigns.find((d) => d.id === designId) || allDesigns[0];

    const variationCount = Math.max(1, Math.min(3, Number(body.variations || 1)));
    const created: Array<{ assetId: string; pinId: string; url: string; title: string }> = [];

    for (let i = 0; i < variationCount; i++) {
      const template =
        variationCount > 1
          ? allDesigns[i % Math.max(1, allDesigns.length)] || chosenDesign
          : chosenDesign;

      const rendered = renderAndSavePinTemplateAsset({
        width: template?.width || 1000,
        height: template?.height || 1500,
        backgroundColor: template?.backgroundColor || '#FFFFFF',
        accentColor: template?.accentColor || '#C81E3A',
        textColor: template?.textColor || '#0F172A',
        fontFamily: template?.fontFamily || 'Plus Jakarta Sans',
        layoutType: template?.layoutType || 'editorial_split',
        headline: i === 0 ? headline : `${headline} (${i === 1 ? 'Checklist' : 'Quick Guide'})`,
        supportingText: String(body.supportingText || 'Actionable tips designed for Pinterest discovery'),
        ctaText: String(body.ctaText || template?.ctaText || 'Read the full guide'),
        websiteLabel: destinationUrl,
        brandName: String(body.brandName || 'PinPilot Studio'),
        kicker: String(body.kicker || 'PINTEREST GUIDE'),
      });

      const assetId = newId('asset');
      db.insert(pinAssets)
        .values({
          id: assetId,
          websiteId: typeof body.websiteId === 'string' && body.websiteId ? body.websiteId : null,
          articleId: typeof body.articleId === 'string' && body.articleId ? body.articleId : null,
          designId: template?.id ?? null,
          filename: rendered.filename,
          storagePath: rendered.storagePath,
          mimeType: rendered.mimeType,
          width: rendered.width,
          height: rendered.height,
          sourceType: 'template_svg',
          promptUsed: headline,
          createdAt: now,
        })
        .run();

      const pinId = newId('pin');
      const pinTitle = (i === 0 ? headline : `${headline} — Variation ${i + 1}`).slice(0, 100);
      const pinDesc = String(
        body.seoDescription ||
          `${headline}. ${String(body.supportingText || '')} Visit ${destinationUrl} for the full breakdown.`,
      ).slice(0, 500);

      db.insert(pinterestPins)
        .values({
          id: pinId,
          websiteId: typeof body.websiteId === 'string' && body.websiteId ? body.websiteId : null,
          articleId: typeof body.articleId === 'string' && body.articleId ? body.articleId : null,
          assetId,
          title: pinTitle,
          description: pinDesc,
          altText: String(body.altText || `Vertical Pinterest graphic titled ${headline}`),
          destinationUrl,
          keywordsJson: JSON.stringify(body.keywords || []),
          suggestedBoard: String(body.suggestedBoard || ''),
          contentHash: sha256Hex(`${pinTitle}|${destinationUrl}|${assetId}`),
          status: 'draft',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      created.push({
        assetId,
        pinId,
        url: `/api/assets/${rendered.filename}`,
        title: pinTitle,
      });
    }

    return NextResponse.json({ ok: true, created }, { status: 201 });
  }

  return NextResponse.json({ error: 'Unsupported pin action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const designId = req.nextUrl.searchParams.get('designId');
  const assetId = req.nextUrl.searchParams.get('assetId');
  const db = getDb();
  if (designId) {
    db.delete(pinDesigns).where(eq(pinDesigns.id, designId)).run();
    return NextResponse.json({ ok: true });
  }
  if (assetId) {
    db.delete(pinAssets).where(eq(pinAssets.id, assetId)).run();
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Missing designId or assetId' }, { status: 400 });
}
