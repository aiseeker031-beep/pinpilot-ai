import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { prompts, promptVersions, promptExecutions } from '@/db/schema';
import { requireAuth } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';
import {
  composePromptPipeline,
  extractPromptVariables,
  renderPromptTemplate,
} from '@/lib/prompts/composer';
import { runAiCompletion } from '@/lib/ai/adapters';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const list = db.select().from(prompts).orderBy(desc(prompts.updatedAt)).all();
  const versions = db.select().from(promptVersions).orderBy(desc(promptVersions.version)).all();
  const history = db.select().from(promptExecutions).orderBy(desc(promptExecutions.createdAt)).limit(25).all();

  return NextResponse.json({
    prompts: list.map((p) => ({
      ...p,
      variables: JSON.parse(p.variablesJson || '[]'),
      versions: versions.filter((v) => v.promptId === p.id),
    })),
    executions: history,
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    action?: 'create' | 'duplicate';
    sourceId?: string;
    name?: string;
    category?: string;
    description?: string;
    systemInstruction?: string;
    template?: string;
    taskType?: string;
  };
  const db = getDb();
  const now = new Date().toISOString();

  if (body.action === 'duplicate' && body.sourceId) {
    const src = db.select().from(prompts).where(eq(prompts.id, body.sourceId)).get();
    if (!src) return NextResponse.json({ error: 'Source prompt not found' }, { status: 404 });
    const id = newId('prompt');
    db.insert(prompts)
      .values({
        ...src,
        id,
        name: `${src.name} (Copy)`,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(promptVersions)
      .values({
        id: newId('pv'),
        promptId: id,
        version: 1,
        systemInstruction: src.systemInstruction,
        template: src.template,
        variablesJson: src.variablesJson,
        createdAt: now,
      })
      .run();
    return NextResponse.json({ id, ok: true }, { status: 201 });
  }

  if (!body.name?.trim() || !body.template?.trim()) {
    return NextResponse.json({ error: 'Prompt name and template are required' }, { status: 400 });
  }

  const vars = extractPromptVariables(body.template);
  const id = newId('prompt');
  db.insert(prompts)
    .values({
      id,
      name: body.name.trim(),
      category: body.category?.trim() || 'general',
      description: body.description?.trim() || '',
      systemInstruction: body.systemInstruction?.trim() || '',
      template: body.template,
      variablesJson: JSON.stringify(vars),
      taskType: body.taskType?.trim() || 'general',
      version: 1,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(promptVersions)
    .values({
      id: newId('pv'),
      promptId: id,
      version: 1,
      systemInstruction: body.systemInstruction?.trim() || '',
      template: body.template,
      variablesJson: JSON.stringify(vars),
      createdAt: now,
    })
    .run();

  return NextResponse.json({ id, variables: vars, ok: true }, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    id: string;
    name?: string;
    category?: string;
    description?: string;
    systemInstruction?: string;
    template: string;
    taskType?: string;
  };
  const db = getDb();
  const existing = db.select().from(prompts).where(eq(prompts.id, body.id)).get();
  if (!existing) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });

  const now = new Date().toISOString();
  const nextVersion = existing.version + 1;
  const vars = extractPromptVariables(body.template);

  db.update(prompts)
    .set({
      name: body.name?.trim() || existing.name,
      category: body.category?.trim() || existing.category,
      description: body.description ?? existing.description,
      systemInstruction: body.systemInstruction ?? existing.systemInstruction,
      template: body.template,
      variablesJson: JSON.stringify(vars),
      taskType: body.taskType || existing.taskType,
      version: nextVersion,
      updatedAt: now,
    })
    .where(eq(prompts.id, body.id))
    .run();

  db.insert(promptVersions)
    .values({
      id: newId('pv'),
      promptId: body.id,
      version: nextVersion,
      systemInstruction: body.systemInstruction ?? existing.systemInstruction,
      template: body.template,
      variablesJson: JSON.stringify(vars),
      createdAt: now,
    })
    .run();

  return NextResponse.json({ ok: true, version: nextVersion, variables: vars });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as {
    action: 'preview' | 'execute';
    promptIds: string[];
    variables: Record<string, string>;
    providerId?: string;
    model?: string;
  };

  const db = getDb();
  const selected = (body.promptIds || [])
    .map((id) => db.select().from(prompts).where(eq(prompts.id, id)).get())
    .filter((p): p is typeof prompts.$inferSelect => Boolean(p));

  if (selected.length === 0) {
    return NextResponse.json({ error: 'Select at least one prompt to test or combine' }, { status: 400 });
  }

  const composed =
    selected.length === 1
      ? {
          combinedSystemInstruction: selected[0].systemInstruction,
          combinedPrompt: renderPromptTemplate(selected[0].template, body.variables || {}).rendered,
          missingVariables: renderPromptTemplate(selected[0].template, body.variables || {}).missingVariables,
        }
      : composePromptPipeline(
          selected.map((s) => ({
            name: s.name,
            systemInstruction: s.systemInstruction,
            template: s.template,
          })),
          body.variables || {},
        );

  if (body.action === 'preview') {
    return NextResponse.json({ ok: true, ...composed });
  }

  const started = Date.now();
  try {
    const res = await runAiCompletion({
      providerId: body.providerId,
      model: body.model,
      systemInstruction: composed.combinedSystemInstruction,
      prompt: composed.combinedPrompt,
    });
    const durationMs = Date.now() - started;
    db.insert(promptExecutions)
      .values({
        id: newId('pex'),
        promptId: selected[0].id,
        renderedPrompt: composed.combinedPrompt,
        output: res.text,
        modelUsed: res.model,
        durationMs,
        status: 'success',
        createdAt: new Date().toISOString(),
      })
      .run();

    return NextResponse.json({
      ok: true,
      renderedPrompt: composed.combinedPrompt,
      output: res.text,
      model: res.model,
      durationMs,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.insert(promptExecutions)
      .values({
        id: newId('pex'),
        promptId: selected[0].id,
        renderedPrompt: composed.combinedPrompt,
        output: '',
        modelUsed: body.model || null,
        durationMs: Date.now() - started,
        status: 'error',
        error: msg,
        createdAt: new Date().toISOString(),
      })
      .run();
    return NextResponse.json({ ok: false, error: msg, renderedPrompt: composed.combinedPrompt }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing prompt id' }, { status: 400 });
  const db = getDb();
  db.delete(prompts).where(eq(prompts.id, id)).run();
  return NextResponse.json({ ok: true });
}
