import { NextRequest, NextResponse } from 'next/server';
import { eq, desc } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { skills, skillVersions } from '@/db/schema';
import { requireAuth, writeAuditLog } from '@/lib/security/auth';
import { newId } from '@/lib/security/crypto';
import {
  parseJsonSkill,
  parseMarkdownSkill,
  parseZipSkillPackage,
  resolveSkillExecutionChain,
  slugifySkill,
} from '@/lib/skills/engine';
import { runAiCompletion } from '@/lib/ai/adapters';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const list = db.select().from(skills).orderBy(desc(skills.createdAt)).all();
  const versions = db.select().from(skillVersions).orderBy(desc(skillVersions.createdAt)).all();

  return NextResponse.json({
    skills: list.map((s) => ({
      ...s,
      dependencies: JSON.parse(s.dependenciesJson || '[]'),
      associatedTools: JSON.parse(s.associatedToolsJson || '[]'),
      versions: versions.filter((v) => v.skillId === s.id),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const db = getDb();
  const now = new Date().toISOString();
  const contentType = req.headers.get('content-type') || '';

  try {
    let parsed;
    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file');
      if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: 'Upload a .md, .json, or .zip skill file' }, { status: 400 });
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Skill upload exceeds 5MB limit' }, { status: 400 });
      }
      const lower = file.name.toLowerCase();
      const buf = Buffer.from(await file.arrayBuffer());
      if (lower.endsWith('.zip')) {
        parsed = await parseZipSkillPackage(buf, file.name.replace(/\.zip$/i, ''));
      } else if (lower.endsWith('.json')) {
        parsed = parseJsonSkill(buf.toString('utf8'));
      } else if (lower.endsWith('.md') || lower.endsWith('.txt')) {
        parsed = parseMarkdownSkill(buf.toString('utf8'), file.name.replace(/\.(md|txt)$/i, ''));
      } else {
        return NextResponse.json(
          { error: 'Unsupported skill format. Use SKILL.md, .md, .json, or .zip.' },
          { status: 400 },
        );
      }
    } else {
      const body = (await req.json()) as {
        name: string;
        description?: string;
        instructions: string;
        version?: string;
        dependencies?: string[];
        associatedTools?: string[];
        associatedProviderId?: string;
      };
      if (!body.name?.trim() || !body.instructions?.trim()) {
        return NextResponse.json({ error: 'Skill name and instructions are required' }, { status: 400 });
      }
      parsed = {
        slug: slugifySkill(body.name),
        name: body.name.trim(),
        description: body.description?.trim() || '',
        instructions: body.instructions.trim(),
        version: body.version?.trim() || '1.0.0',
        format: 'custom' as const,
        dependencies: Array.isArray(body.dependencies) ? body.dependencies : [],
        associatedTools: Array.isArray(body.associatedTools) ? body.associatedTools : [],
        inputSchema: {},
        outputSchema: {},
      };
    }

    // Validate no circular dependency against existing skills
    const existing = db.select().from(skills).all();
    const existingSlug = existing.find((e) => e.slug === parsed.slug);
    const uniqueSlug = existingSlug ? `${parsed.slug}-${Date.now().toString().slice(-4)}` : parsed.slug;

    const allNodes = [
      ...existing.map((e) => ({
        slug: e.slug,
        name: e.name,
        enabled: e.enabled,
        dependencies: JSON.parse(e.dependenciesJson || '[]') as string[],
      })),
      { slug: uniqueSlug, name: parsed.name, enabled: true, dependencies: parsed.dependencies },
    ];
    if (parsed.dependencies.length > 0) {
      resolveSkillExecutionChain([uniqueSlug], allNodes);
    }

    const id = newId('skill');
    db.insert(skills)
      .values({
        id,
        slug: uniqueSlug,
        name: parsed.name,
        description: parsed.description,
        instructions: parsed.instructions,
        format: parsed.format,
        version: parsed.version,
        enabled: true,
        associatedToolsJson: JSON.stringify(parsed.associatedTools),
        associatedProviderId: null,
        inputSchemaJson: JSON.stringify(parsed.inputSchema),
        outputSchemaJson: JSON.stringify(parsed.outputSchema),
        dependenciesJson: JSON.stringify(parsed.dependencies),
        conditionsJson: '{}',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    db.insert(skillVersions)
      .values({
        id: newId('sv'),
        skillId: id,
        version: parsed.version,
        instructions: parsed.instructions,
        changelog: `Created from ${parsed.format}`,
        createdAt: now,
      })
      .run();

    writeAuditLog({
      userId: auth.user.id,
      action: 'skill.create',
      resourceType: 'skill',
      resourceId: id,
      details: { slug: uniqueSlug, format: parsed.format },
    });

    return NextResponse.json({ id, slug: uniqueSlug, ok: true }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create skill' },
      { status: 400 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req, ['admin', 'editor']);
  if ('error' in auth) return auth.error;

  const body = (await req.json()) as Record<string, unknown>;
  const db = getDb();
  const now = new Date().toISOString();

  if (body.action === 'toggle') {
    const id = String(body.id || '');
    db.update(skills)
      .set({ enabled: Boolean(body.enabled), updatedAt: now })
      .where(eq(skills.id, id))
      .run();
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'run_chain') {
    const targetSlug = String(body.slug || '');
    const userInput = String(body.input || '').trim();
    if (!targetSlug || !userInput) {
      return NextResponse.json({ error: 'Skill slug and input text are required' }, { status: 400 });
    }
    const allSkills = db.select().from(skills).all();
    try {
      const chain = resolveSkillExecutionChain(
        [targetSlug],
        allSkills.map((s) => ({
          slug: s.slug,
          name: s.name,
          enabled: s.enabled,
          dependencies: JSON.parse(s.dependenciesJson || '[]') as string[],
        })),
      );
      const bySlug = new Map(allSkills.map((s) => [s.slug, s]));
      const outputs: Array<{ slug: string; name: string; output: string; model?: string }> = [];
      let rollingContext = userInput;

      for (const node of chain) {
        const full = bySlug.get(node.slug)!;
        const res = await runAiCompletion({
          providerId: full.associatedProviderId || undefined,
          systemInstruction: `Execute Skill "${full.name}" (v${full.version}):\n${full.instructions}`,
          prompt: `Current Chain Context:\n${rollingContext}`,
        });
        outputs.push({ slug: node.slug, name: node.name, output: res.text, model: res.model });
        rollingContext = `${rollingContext}\n\n[${node.name} Output]\n${res.text}`;
      }

      return NextResponse.json({ ok: true, chainOrder: chain.map((c) => c.slug), outputs });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : 'Skill chain failed' },
        { status: 400 },
      );
    }
  }

  return NextResponse.json({ error: 'Unsupported skill action' }, { status: 400 });
}

export async function DELETE(req: NextRequest) {
  const auth = requireAuth(req, ['admin']);
  if ('error' in auth) return auth.error;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing skill id' }, { status: 400 });
  const db = getDb();
  db.delete(skills).where(eq(skills.id, id)).run();
  return NextResponse.json({ ok: true });
}
