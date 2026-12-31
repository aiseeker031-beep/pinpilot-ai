import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { articles, contentPlans } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { newId, sha256Hex } from '@/lib/security/crypto';
import { runAiCompletion, safeParseJsonFromAi } from '@/lib/ai/adapters';
import { computeTextSimilarity, publishArticleToWordPress } from '@/lib/integrations/wordpress';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const list = db.select().from(articles).orderBy(desc(articles.updatedAt)).all();
  return NextResponse.json({
    articles: list.map((a) => ({
      ...a,
      outline: JSON.parse(a.outlineJson || '[]'),
      faqs: JSON.parse(a.faqsJson || '[]'),
      internalLinks: JSON.parse(a.internalLinksJson || '[]'),
      imagePlacements: JSON.parse(a.imagePlacementsJson || '[]'),
      categories: JSON.parse(a.categoriesJson || '[]'),
      tags: JSON.parse(a.tagsJson || '[]'),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    websiteId?: string;
    contentPlanId?: string;
    topic: string;
    keywords?: string;
    brandVoice?: string;
    length?: string;
    targetAudience?: string;
    customInstructions?: string;
    providerId?: string;
    model?: string;
  };

  if (!body.topic?.trim()) {
    return NextResponse.json({ error: 'Article topic is required' }, { status: 400 });
  }

  const prompt = `Write a complete, original, SEO-optimized blog article tailored for Pinterest readers.
Topic: ${body.topic}
Target Keywords: ${body.keywords || body.topic}
Brand Voice: ${body.brandVoice || 'Helpful, clear, practical'}
Target Length: ${body.length || '1000-1400 words'}
Target Audience: ${body.targetAudience || 'Pinterest planners and readers'}
Additional Instructions: ${body.customInstructions || 'None'}

Return strictly valid JSON with this schema:
{
  "title": "Main Article Title",
  "seoTitle": "SEO Title under 60 chars",
  "metaDescription": "Compelling meta description under 155 chars",
  "slug": "url-friendly-slug",
  "excerpt": "2 sentence summary excerpt",
  "outline": ["H2 Heading 1", "H2 Heading 2", "H2 Heading 3"],
  "contentMarkdown": "Full Markdown article with intro, H2/H3 sections, bullet checklists, and conclusion",
  "faqs": [{ "question": "Q1?", "answer": "Concise answer" }],
  "internalLinks": ["Suggested internal link anchor and target topic"],
  "imagePlacements": ["Where to place vertical imagery or step diagrams"],
  "featuredImagePrompt": "Detailed editorial photography prompt for featured image",
  "categories": ["Primary Category"],
  "tags": ["tag1", "tag2", "tag3"]
}`;

  try {
    const aiRes = await runAiCompletion({
      providerId: body.providerId,
      model: body.model,
      taskType: 'article_writing',
      systemInstruction:
        'You are a Senior Editorial SEO Writer. Output strictly valid JSON with thorough, publication-ready Markdown.',
      prompt,
      expectJson: true,
      maxTokens: 4096,
    });

    const parsed = safeParseJsonFromAi<{
      title?: string;
      seoTitle?: string;
      metaDescription?: string;
      slug?: string;
      excerpt?: string;
      outline?: string[];
      contentMarkdown?: string;
      faqs?: Array<{ question: string; answer: string }>;
      internalLinks?: string[];
      imagePlacements?: string[];
      featuredImagePrompt?: string;
      categories?: string[];
      tags?: string[];
    }>(aiRes.text);

    if (!parsed?.contentMarkdown) {
      return NextResponse.json(
        { error: 'AI returned incomplete article JSON', raw: aiRes.text.slice(0, 600) },
        { status: 422 },
      );
    }

    const db = getDb();
    const existing = db.select().from(articles).all();
    let duplicateWarning = '';
    for (const prev of existing) {
      const sim = computeTextSimilarity(parsed.contentMarkdown, prev.contentMarkdown);
      if (sim >= 0.45) {
        duplicateWarning = `High content overlap (${Math.round(sim * 100)}%) detected with existing article "${prev.title}".`;
        break;
      }
    }

    const now = new Date().toISOString();
    const id = newId('art');
    const title = parsed.title || body.topic;

    db.insert(articles)
      .values({
        id,
        websiteId: body.websiteId || null,
        contentPlanId: body.contentPlanId || null,
        title,
        seoTitle: parsed.seoTitle || title.slice(0, 60),
        metaDescription: parsed.metaDescription || '',
        slug:
          parsed.slug ||
          title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, ''),
        excerpt: parsed.excerpt || '',
        outlineJson: JSON.stringify(parsed.outline || []),
        contentMarkdown: parsed.contentMarkdown,
        faqsJson: JSON.stringify(parsed.faqs || []),
        internalLinksJson: JSON.stringify(parsed.internalLinks || []),
        imagePlacementsJson: JSON.stringify(parsed.imagePlacements || []),
        featuredImagePrompt: parsed.featuredImagePrompt || '',
        categoriesJson: JSON.stringify(parsed.categories || []),
        tagsJson: JSON.stringify(parsed.tags || []),
        contentHash: sha256Hex(parsed.contentMarkdown),
        duplicateWarning,
        status: 'draft',
        modelUsed: aiRes.model,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    if (body.contentPlanId) {
      db.update(contentPlans)
        .set({ status: 'writing', articleId: id, updatedAt: now })
        .where(eq(contentPlans.id, body.contentPlanId))
        .run();
    }

    return NextResponse.json({ id, duplicateWarning, modelUsed: aiRes.model, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Article generation failed' },
      { status: 400 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    id: string;
    action: 'update' | 'transform' | 'publish_wordpress';
    mode?: 'rewrite' | 'expand' | 'summarize' | 'seo_optimize' | 'grammar';
    title?: string;
    contentMarkdown?: string;
    seoTitle?: string;
    metaDescription?: string;
    status?: string;
    wpStatus?: 'draft' | 'publish';
    websiteId?: string;
  };

  const db = getDb();
  const article = db.select().from(articles).where(eq(articles.id, body.id)).get();
  if (!article) return NextResponse.json({ error: 'Article not found' }, { status: 404 });
  const now = new Date().toISOString();

  if (body.action === 'update') {
    const nextContent = body.contentMarkdown ?? article.contentMarkdown;
    db.update(articles)
      .set({
        title: body.title ?? article.title,
        seoTitle: body.seoTitle ?? article.seoTitle,
        metaDescription: body.metaDescription ?? article.metaDescription,
        contentMarkdown: nextContent,
        contentHash: sha256Hex(nextContent),
        status: body.status ?? article.status,
        updatedAt: now,
      })
      .where(eq(articles.id, article.id))
      .run();
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'transform') {
    const modeMap: Record<string, string> = {
      rewrite: 'Rewrite this Markdown article for sharper clarity and stronger reader engagement while keeping all facts.',
      expand: 'Expand this Markdown article with deeper practical examples, checklists, and actionable steps.',
      summarize: 'Condense this Markdown article into a crisp, scannable executive summary while preserving headings.',
      seo_optimize: 'Optimize this Markdown article headings and phrasing for stronger Pinterest & Google SEO.',
      grammar: 'Polish grammar, sentence rhythm, and readability throughout this Markdown article.',
    };
    const instruction = modeMap[body.mode || 'rewrite'] || modeMap.rewrite;
    try {
      const aiRes = await runAiCompletion({
        taskType: 'content_rewriting',
        systemInstruction: 'Return only the improved Markdown article without commentary fences.',
        prompt: `${instruction}\n\nArticle:\n${article.contentMarkdown}`,
        maxTokens: 4096,
      });
      db.update(articles)
        .set({
          contentMarkdown: aiRes.text.trim(),
          contentHash: sha256Hex(aiRes.text.trim()),
          modelUsed: aiRes.model,
          updatedAt: now,
        })
        .where(eq(articles.id, article.id))
        .run();
      return NextResponse.json({ ok: true, contentMarkdown: aiRes.text.trim() });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Article transform failed' },
        { status: 400 },
      );
    }
  }

  if (body.action === 'publish_wordpress') {
    const targetSiteId = body.websiteId || article.websiteId;
    if (!targetSiteId) {
      return NextResponse.json(
        { error: 'Assign a website with WordPress credentials before publishing.' },
        { status: 400 },
      );
    }
    try {
      const wpRes = await publishArticleToWordPress({
        websiteId: targetSiteId,
        title: article.title,
        contentHtml: article.contentMarkdown,
        excerpt: article.excerpt,
        status: body.wpStatus === 'publish' ? 'publish' : 'draft',
      });
      db.update(articles)
        .set({
          wpPostId: wpRes.wpPostId,
          wpPostUrl: wpRes.wpPostUrl,
          status: body.wpStatus === 'publish' ? 'published' : 'wp_draft',
          updatedAt: now,
        })
        .where(eq(articles.id, article.id))
        .run();
      writeAuditLog({
        userId: auth.user.id,
        action: 'wordpress.publish_article',
        resourceType: 'article',
        resourceId: article.id,
        details: wpRes,
      });
      return NextResponse.json({ ok: true, ...wpRes });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'WordPress publish failed' },
        { status: 400 },
      );
    }
  }

  return NextResponse.json({ error: 'Unsupported article action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing article id' }, { status: 400 });
  const db = getDb();
  db.delete(articles).where(eq(articles.id, id)).run();
  return NextResponse.json({ ok: true });
}
