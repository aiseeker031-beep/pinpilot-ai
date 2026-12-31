import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { contentPlans } from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';
import { runAiCompletion, safeParseJsonFromAi } from '@/lib/ai/adapters';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const list = db.select().from(contentPlans).orderBy(desc(contentPlans.targetPublishDate)).all();
  return NextResponse.json({
    plans: list.map((p) => ({
      ...p,
      secondaryKeywords: JSON.parse(p.secondaryKeywordsJson || '[]'),
      outline: JSON.parse(p.outlineJson || '[]'),
      pinConcepts: JSON.parse(p.pinConceptsJson || '[]'),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();
  const now = new Date().toISOString();

  // AI bulk calendar generation
  if (body.mode === 'ai_generate') {
    const niche = String(body.niche || '').trim();
    const count = Math.max(1, Math.min(10, Number(body.count || 4)));
    if (!niche) {
      return NextResponse.json({ error: 'Niche or topic focus is required' }, { status: 400 });
    }

    const prompt = `Generate a ${count}-item Pinterest & SEO editorial content calendar.
Inputs:
- Niche: ${niche}
- Target Audience: ${String(body.targetAudience || 'Pinterest planners & shoppers')}
- Season: ${String(body.season || 'Evergreen')}
- Country: ${String(body.country || 'United States')}
- Seed Keywords: ${String(body.keywords || '')}
- Frequency: ${String(body.frequency || '3 times per week')}

Return strictly valid JSON:
{
  "plans": [
    {
      "topic": "Topic name",
      "primaryKeyword": "primary long-tail keyword",
      "secondaryKeywords": ["kw1", "kw2", "kw3"],
      "searchIntent": "informational | commercial | transactional | inspirational",
      "suggestedTitle": "Compelling SEO Article Title",
      "contentFormat": "How-To Guide | Listicle | Comparison | Checklist",
      "outline": ["H2 Intro", "H2 Core Steps", "H2 Pro Tips", "H2 FAQ"],
      "suggestedBoard": "Board Name",
      "pinConcepts": ["Visual concept 1", "Visual concept 2"],
      "priority": "high | medium | low"
    }
  ]
}`;

    try {
      const aiRes = await runAiCompletion({
        taskType: 'research',
        systemInstruction: 'You are an Editorial Content Planner. Return strictly valid JSON.',
        prompt,
        expectJson: true,
      });
      const parsed = safeParseJsonFromAi<{
        plans?: Array<{
          topic: string;
          primaryKeyword: string;
          secondaryKeywords?: string[];
          searchIntent?: string;
          suggestedTitle: string;
          contentFormat?: string;
          outline?: string[];
          suggestedBoard?: string;
          pinConcepts?: string[];
          priority?: string;
        }>;
      }>(aiRes.text);

      if (!parsed?.plans?.length) {
        return NextResponse.json({ error: 'AI did not return valid content plan JSON' }, { status: 422 });
      }

      const createdIds: string[] = [];
      parsed.plans.forEach((plan, idx) => {
        const id = newId('plan');
        const publishDate = new Date(Date.now() + (idx + 1) * 2 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        db.insert(contentPlans)
          .values({
            id,
            websiteId: typeof body.websiteId === 'string' && body.websiteId ? body.websiteId : null,
            topic: plan.topic || niche,
            primaryKeyword: plan.primaryKeyword || niche,
            secondaryKeywordsJson: JSON.stringify(plan.secondaryKeywords || []),
            searchIntent: plan.searchIntent || 'informational',
            targetAudience: String(body.targetAudience || ''),
            suggestedTitle: plan.suggestedTitle || plan.topic,
            contentFormat: plan.contentFormat || 'How-To Guide',
            outlineJson: JSON.stringify(plan.outline || []),
            suggestedBoard: plan.suggestedBoard || niche,
            pinConceptsJson: JSON.stringify(plan.pinConcepts || []),
            targetPublishDate: publishDate,
            priority: plan.priority || 'medium',
            status: 'planned',
            createdAt: now,
            updatedAt: now,
          })
          .run();
        createdIds.push(id);
      });

      return NextResponse.json({ ok: true, count: createdIds.length, ids: createdIds }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Content plan generation failed' },
        { status: 400 },
      );
    }
  }

  // Manual creation
  const topic = String(body.topic || '').trim();
  const primaryKeyword = String(body.primaryKeyword || topic).trim();
  const suggestedTitle = String(body.suggestedTitle || topic).trim();
  if (!topic) {
    return NextResponse.json({ error: 'Topic is required' }, { status: 400 });
  }
  const id = newId('plan');
  db.insert(contentPlans)
    .values({
      id,
      websiteId: typeof body.websiteId === 'string' && body.websiteId ? body.websiteId : null,
      topic,
      primaryKeyword,
      secondaryKeywordsJson: JSON.stringify(body.secondaryKeywords || []),
      searchIntent: String(body.searchIntent || 'informational'),
      targetAudience: String(body.targetAudience || ''),
      suggestedTitle,
      contentFormat: String(body.contentFormat || 'How-To Guide'),
      outlineJson: JSON.stringify(body.outline || []),
      suggestedBoard: String(body.suggestedBoard || ''),
      pinConceptsJson: JSON.stringify(body.pinConcepts || []),
      targetPublishDate:
        String(body.targetPublishDate || new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10)),
      priority: String(body.priority || 'medium'),
      status: 'planned',
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return NextResponse.json({ id, ok: true }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    id: string;
    status?: string;
    priority?: string;
    suggestedTitle?: string;
    targetPublishDate?: string;
    suggestedBoard?: string;
  };
  if (!body.id) return NextResponse.json({ error: 'Missing plan id' }, { status: 400 });

  const db = getDb();
  const updates: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (body.status) updates.status = body.status;
  if (body.priority) updates.priority = body.priority;
  if (body.suggestedTitle) updates.suggestedTitle = body.suggestedTitle;
  if (body.targetPublishDate) updates.targetPublishDate = body.targetPublishDate;
  if (body.suggestedBoard !== undefined) updates.suggestedBoard = body.suggestedBoard;

  db.update(contentPlans).set(updates).where(eq(contentPlans.id, body.id)).run();
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing plan id' }, { status: 400 });
  const db = getDb();
  db.delete(contentPlans).where(eq(contentPlans.id, id)).run();
  return NextResponse.json({ ok: true });
}
