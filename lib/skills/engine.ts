import JSZip from 'jszip';

export interface ParsedSkillDefinition {
  slug: string;
  name: string;
  description: string;
  instructions: string;
  version: string;
  format: 'skill_md' | 'markdown' | 'json' | 'zip' | 'custom';
  dependencies: string[];
  associatedTools: string[];
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export function slugifySkill(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'custom-skill'
  );
}

/**
 * Parses SKILL.md (YAML frontmatter + markdown body) or plain markdown files.
 */
export function parseMarkdownSkill(
  rawContent: string,
  fallbackName = 'Uploaded Skill',
): ParsedSkillDefinition {
  const trimmed = rawContent.trim();
  const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);

  let name = fallbackName;
  let description = '';
  let version = '1.0.0';
  let dependencies: string[] = [];
  let associatedTools: string[] = [];
  let instructions = trimmed;
  let format: ParsedSkillDefinition['format'] = 'markdown';

  if (fmMatch) {
    format = 'skill_md';
    const frontmatter = fmMatch[1];
    instructions = fmMatch[2].trim();
    for (const line of frontmatter.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line
        .slice(idx + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (key === 'name' && val) name = val;
      if (key === 'description' && val) description = val;
      if (key === 'version' && val) version = val;
      if (key === 'dependencies' && val) {
        dependencies = val
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
      if (key === 'tools' && val) {
        associatedTools = val
          .replace(/^\[|\]$/g, '')
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      }
    }
  } else {
    const headingMatch = trimmed.match(/^#\s+(.+)$/m);
    if (headingMatch?.[1]) {
      name = headingMatch[1].trim();
    }
  }

  return {
    slug: slugifySkill(name),
    name,
    description: description || `Custom instruction skill: ${name}`,
    instructions,
    version,
    format,
    dependencies,
    associatedTools,
    inputSchema: { type: 'object', properties: { input: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { output: { type: 'string' } } },
  };
}

/**
 * Parses a JSON skill definition safely.
 */
export function parseJsonSkill(rawJson: string): ParsedSkillDefinition {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  const name = String(parsed.name || 'JSON Skill').trim();
  const instructions = String(parsed.instructions || '').trim();
  if (!instructions) {
    throw new Error('JSON skill definition must contain non-empty "instructions"');
  }
  return {
    slug: slugifySkill(String(parsed.slug || name)),
    name,
    description: String(parsed.description || ''),
    instructions,
    version: String(parsed.version || '1.0.0'),
    format: 'json',
    dependencies: Array.isArray(parsed.dependencies)
      ? parsed.dependencies.map(String)
      : [],
    associatedTools: Array.isArray(parsed.associatedTools)
      ? parsed.associatedTools.map(String)
      : [],
    inputSchema:
      parsed.inputSchema && typeof parsed.inputSchema === 'object'
        ? (parsed.inputSchema as Record<string, unknown>)
        : {},
    outputSchema:
      parsed.outputSchema && typeof parsed.outputSchema === 'object'
        ? (parsed.outputSchema as Record<string, unknown>)
        : {},
  };
}

/**
 * Extracts SKILL.md or skill.json from an uploaded ZIP archive with zip-slip protection.
 */
export async function parseZipSkillPackage(
  buffer: Buffer,
  fallbackName = 'ZIP Skill Package',
): Promise<ParsedSkillDefinition> {
  const zip = await JSZip.loadAsync(buffer);
  const fileNames = Object.keys(zip.files);

  // Reject path traversal entries (zip-slip)
  for (const name of fileNames) {
    if (name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
      throw new Error(`Rejected unsafe path inside ZIP package: ${name}`);
    }
  }

  const skillMdKey = fileNames.find((f) => /(^|\/)SKILL\.md$/i.test(f));
  if (skillMdKey) {
    const content = await zip.files[skillMdKey].async('string');
    const parsed = parseMarkdownSkill(content, fallbackName);
    return { ...parsed, format: 'zip' };
  }

  const jsonKey = fileNames.find((f) => /(^|\/)skill\.json$/i.test(f));
  if (jsonKey) {
    const content = await zip.files[jsonKey].async('string');
    const parsed = parseJsonSkill(content);
    return { ...parsed, format: 'zip' };
  }

  const anyMdKey = fileNames.find((f) => f.toLowerCase().endsWith('.md'));
  if (anyMdKey) {
    const content = await zip.files[anyMdKey].async('string');
    const parsed = parseMarkdownSkill(content, fallbackName);
    return { ...parsed, format: 'zip' };
  }

  throw new Error('ZIP package must contain SKILL.md, skill.json, or a Markdown file');
}

export interface SkillNode {
  slug: string;
  name: string;
  dependencies: string[];
  enabled: boolean;
}

/**
 * Resolves a skill execution chain in topological order and rejects circular loops.
 */
export function resolveSkillExecutionChain(
  targetSlugs: string[],
  allSkills: SkillNode[],
): SkillNode[] {
  const bySlug = new Map(allSkills.map((s) => [s.slug, s]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const order: SkillNode[] = [];

  const visit = (slug: string, trail: string[]) => {
    if (visiting.has(slug)) {
      throw new Error(
        `Circular skill execution loop prevented: ${[...trail, slug].join(' -> ')}`,
      );
    }
    if (visited.has(slug)) return;

    const skill = bySlug.get(slug);
    if (!skill) {
      throw new Error(`Referenced skill not found: ${slug}`);
    }
    if (!skill.enabled) {
      throw new Error(`Required skill is disabled: ${skill.name}`);
    }

    visiting.add(slug);
    for (const dep of skill.dependencies) {
      visit(dep, [...trail, slug]);
    }
    visiting.delete(slug);
    visited.add(slug);
    order.push(skill);
  };

  for (const slug of targetSlugs) {
    visit(slug, []);
  }
  return order;
}
