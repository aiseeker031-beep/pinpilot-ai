import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { researchResults, keywords } from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';
import { runAiCompletion, safeParseJsonFromAi } from '@/lib/ai/adapters';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const results = db.select().from(researchResults).orderBy(desc(researchResults.createdAt)).all();
  const kwList = db.select().from(keywords).orderBy(desc(keywords.createdAt)).all();

  return NextResponse.json({
    research: results.map((r) => ({
      ...r,
      seedKeywords: JSON.parse(r.seedKeywordsJson || '[]'),
      competitorUrls: JSON.parse(r.competitorUrlsJson || '[]'),
      topics: JSON.parse(r.topicsJson || '[]'),
      contentGaps: JSON.parse(r.contentGapsJson || '[]'),
      seasonalOpportunities: JSON.parse(r.seasonalOpportunitiesJson || '[]'),
      pinterestTopics: JSON.parse(r.pinterestTopicsJson || '[]'),
      keywords: kwList.filter((k) => k.researchId === r.id),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    websiteId?: string;
    websiteUrl?: string;
    niche: string;
    targetAudience?: string;
    country?: string;
    language?: string;
    seedKeywords?: string[];
    competitorUrls?: string[];
    providerId?: string;
    model?: string;
  };

  if (!body.niche?.trim()) {
    return NextResponse.json({ error: 'Niche is required for research' }, { status: 400 });
  }

  const prompt = `Conduct Pinterest niche, keyword, and trend research for the following brief.
IMPORTANT: Do NOT fabricate live search volumes or live traffic statistics. Provide qualitative AI-estimated opportunity scores (1-100) clearly labeled as estimates.

Brief:
- Niche: ${body.niche}
- Website URL: ${body.websiteUrl || 'Not provided'}
- Target Audience: ${body.targetAudience || 'General Pinterest audience'}
- Country: ${body.country || 'United States'}
- Language: ${body.language || 'English'}
- Seed Keywords: ${(body.seedKeywords || []).join(', ') || 'None'}
- Competitor URLs: ${(body.competitorUrls || []).join(', ') || 'None'}

Return strictly valid JSON with this structure:
{
  "summary": "2-3 sentence strategic summary",
  "topics": ["topic 1", "topic 2", "topic 3", "topic 4", "topic 5"],
  "contentGaps": ["gap 1", "gap 2", "gap 3"],
  "seasonalOpportunities": ["seasonal angle 1", "seasonal angle 2", "seasonal angle 3"],
  "pinterestTopics": ["pinterest board topic 1", "pinterest board topic 2", "pinterest board topic 3", "pinterest board topic 4"],
  "keywords": [
    {
      "keyword": "long tail keyword phrase",
      "searchIntent": "informational | commercial | transactional | inspirational",
      "isLongTail": true,
      "opportunityScore": 82,
      "notes": "Why this angle fits Pinterest discovery"
    }
  ]
}`;

  try {
    const aiRes = await runAiCompletion({
      providerId: body.providerId,
      model: body.model,
      taskType: 'research',
      systemInstruction:
        'You are a Pinterest Niche & Keyword Research Engine. Never invent live search volume numbers. Always return clean JSON.',
      prompt,
      expectJson: true,
    });

    const parsed = safeParseJsonFromAi<{
      summary?: string;
      topics?: string[];
      contentGaps?: string[];
      seasonalOpportunities?: string[];
      pinterestTopics?: string[];
      keywords?: Array<{
        keyword: string;
        searchIntent?: string;
        isLongTail?: boolean;
        opportunityScore?: number;
        notes?: string;
      }>;
    }>(aiRes.text);

    if (!parsed) {
      return NextResponse.json(
        { error: 'AI model did not return valid JSON research output', raw: aiRes.text },
        { status: 422 },
      );
    }

    const db = getDb();
    const now = new Date().toISOString();
    const researchId = newId('res');

    db.insert(researchResults)
      .values({
        id: researchId,
        websiteId: body.websiteId || null,
        niche: body.niche.trim(),
        targetAudience: body.targetAudience?.trim() || '',
        country: body.country?.trim() || 'United States',
        language: body.language?.trim() || 'English',
        seedKeywordsJson: JSON.stringify(body.seedKeywords || []),
        competitorUrlsJson: JSON.stringify(body.competitorUrls || []),
        topicsJson: JSON.stringify(parsed.topics || []),
        contentGapsJson: JSON.stringify(parsed.contentGaps || []),
        seasonalOpportunitiesJson: JSON.stringify(parsed.seasonalOpportunities || []),
        pinterestTopicsJson: JSON.stringify(parsed.pinterestTopics || []),
        dataSource: 'ai_estimate',
        summary: parsed.summary || '',
        modelUsed: aiRes.model,
        createdAt: now,
      })
      .run();

    for (const kw of (parsed.keywords || []).slice(0, 20)) {
      if (!kw.keyword?.trim()) continue;
      db.insert(keywords)
        .values({
          id: newId('kw'),
          websiteId: body.websiteId || null,
          researchId,
          keyword: kw.keyword.trim(),
          searchIntent: kw.searchIntent || 'informational',
          isLongTail: Boolean(kw.isLongTail),
          dataSource: 'ai_estimate',
          opportunityScore: Math.max(1, Math.min(100, Number(kw.opportunityScore || 70))),
          notes: kw.notes || '',
          createdAt: now,
        })
        .run();
    }

    return NextResponse.json({ id: researchId, dataSource: 'ai_estimate', modelUsed: aiRes.model, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Research execution failed' },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing research id' }, { status: 400 });
  const db = getDb();
  db.delete(researchResults).where(eq(researchResults.id, id)).run();
  return NextResponse.json({ ok: true });
}
