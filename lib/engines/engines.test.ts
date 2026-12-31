import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { ExtensionRegistry } from '@/lib/extensions/registry';
import {
  parseMarkdownSkill,
  parseJsonSkill,
  parseZipSkillPackage,
  resolveSkillExecutionChain,
} from '@/lib/skills/engine';
import {
  extractPromptVariables,
  renderPromptTemplate,
  composePromptPipeline,
} from '@/lib/prompts/composer';
import {
  computeTopologicalLayers,
  evaluateConditionExpression,
  applyOutputMapping,
} from '@/lib/workflows/dag';
import { extractByDotPath } from '@/lib/ai/adapters';
import { stripHtmlTags, computeTextSimilarity } from '@/lib/integrations/wordpress';
import { buildPinSvgMarkup } from '@/lib/pins/renderer';

describe('Extension Registry & Dependency Resolution', () => {
  it('resolves transitive dependencies in topological execution order', () => {
    const reg = new ExtensionRegistry();
    reg.register({
      id: 'ext.a',
      name: 'Base',
      version: '1.0.0',
      category: 'custom_tool',
      description: 'Base',
      capabilities: ['base'],
      configSchema: {},
      inputSchema: {},
      outputSchema: {},
      permissions: [],
      dependencies: [],
    });
    reg.register({
      id: 'ext.b',
      name: 'Mid',
      version: '1.0.0',
      category: 'custom_tool',
      description: 'Mid',
      capabilities: ['mid'],
      configSchema: {},
      inputSchema: {},
      outputSchema: {},
      permissions: [],
      dependencies: ['ext.a'],
    });
    reg.register({
      id: 'ext.c',
      name: 'Top',
      version: '1.0.0',
      category: 'custom_tool',
      description: 'Top',
      capabilities: ['top'],
      configSchema: {},
      inputSchema: {},
      outputSchema: {},
      permissions: [],
      dependencies: ['ext.b'],
    });

    const ordered = reg.resolveDependencies('ext.c').map((m) => m.id);
    assert.deepEqual(ordered, ['ext.a', 'ext.b', 'ext.c']);
  });

  it('rejects circular extension dependencies', () => {
    const reg = new ExtensionRegistry();
    reg.register({
      id: 'ext.x',
      name: 'X',
      version: '1.0.0',
      category: 'skill',
      description: 'X',
      capabilities: [],
      configSchema: {},
      inputSchema: {},
      outputSchema: {},
      permissions: [],
      dependencies: ['ext.y'],
    });
    reg.register({
      id: 'ext.y',
      name: 'Y',
      version: '1.0.0',
      category: 'skill',
      description: 'Y',
      capabilities: [],
      configSchema: {},
      inputSchema: {},
      outputSchema: {},
      permissions: [],
      dependencies: ['ext.x'],
    });

    assert.throws(() => reg.resolveDependencies('ext.x'), /Circular extension dependency/);
  });
});

describe('Skill Parser, ZIP Security & Chaining', () => {
  it('parses SKILL.md YAML frontmatter and body', () => {
    const md = `---
name: Pinterest SEO Master
description: Crafts high-CTR Pinterest pin metadata
version: 2.1.0
dependencies: [pinterest-research, keyword-research]
tools: [fetch_board_keywords]
---
Always return JSON with title, description, and altText.`;

    const parsed = parseMarkdownSkill(md);
    assert.equal(parsed.format, 'skill_md');
    assert.equal(parsed.slug, 'pinterest-seo-master');
    assert.equal(parsed.version, '2.1.0');
    assert.deepEqual(parsed.dependencies, ['pinterest-research', 'keyword-research']);
    assert.deepEqual(parsed.associatedTools, ['fetch_board_keywords']);
    assert.match(parsed.instructions, /Always return JSON/);
  });

  it('parses JSON skill definitions and rejects missing instructions', () => {
    const parsed = parseJsonSkill(
      JSON.stringify({
        name: 'Pin Hook Writer',
        instructions: 'Write 5 curiosity-driven pin hooks.',
        dependencies: ['keyword-research'],
      }),
    );
    assert.equal(parsed.format, 'json');
    assert.equal(parsed.slug, 'pin-hook-writer');
    assert.throws(() => parseJsonSkill(JSON.stringify({ name: 'Empty' })));
  });

  it('extracts valid ZIP skill packages and rejects zip-slip traversal paths', async () => {
    const validZip = new JSZip();
    validZip.file(
      'my-skill/SKILL.md',
      '---\nname: Zip Research Skill\nversion: 1.2.0\n---\nExtract seasonal keywords.',
    );
    const validBuf = await validZip.generateAsync({ type: 'nodebuffer' });
    const parsed = await parseZipSkillPackage(validBuf);
    assert.equal(parsed.format, 'zip');
    assert.equal(parsed.name, 'Zip Research Skill');

    const evilZip = new JSZip();
    evilZip.file('../evil.txt', 'nope');
    const evilBuf = await evilZip.generateAsync({ type: 'nodebuffer' });
    await assert.rejects(() => parseZipSkillPackage(evilBuf), /unsafe path/i);
  });

  it('resolves skill chains topologically and prevents circular loops', () => {
    const skills = [
      { slug: 'research', name: 'Research', dependencies: [], enabled: true },
      { slug: 'keywords', name: 'Keywords', dependencies: ['research'], enabled: true },
      { slug: 'seo', name: 'SEO', dependencies: ['keywords'], enabled: true },
    ];
    const chain = resolveSkillExecutionChain(['seo'], skills).map((s) => s.slug);
    assert.deepEqual(chain, ['research', 'keywords', 'seo']);

    const cyclic = [
      { slug: 'a', name: 'A', dependencies: ['b'], enabled: true },
      { slug: 'b', name: 'B', dependencies: ['a'], enabled: true },
    ];
    assert.throws(
      () => resolveSkillExecutionChain(['a'], cyclic),
      /Circular skill execution loop/,
    );
  });
});

describe('Prompt Composer & Pipeline', () => {
  it('extracts variables, renders substitutions, and tracks missing vars', () => {
    const tpl =
      'Write a Pinterest pin for {{product_name}} targeting {{target_keyword}} on {{website_url}}.';
    assert.deepEqual(extractPromptVariables(tpl), [
      'product_name',
      'target_keyword',
      'website_url',
    ]);

    const res = renderPromptTemplate(tpl, {
      product_name: 'Ceramic Pour-Over Kit',
      target_keyword: 'minimalist coffee station',
    });
    assert.match(res.rendered, /Ceramic Pour-Over Kit/);
    assert.match(res.rendered, /minimalist coffee station/);
    assert.deepEqual(res.missingVariables, ['website_url']);
  });

  it('composes multi-stage prompt pipelines', () => {
    const composed = composePromptPipeline(
      [
        { name: 'Research', systemInstruction: 'Be factual.', template: 'Analyze {{niche}}' },
        { name: 'Pin Copy', systemInstruction: 'Be concise.', template: 'Draft pin for {{niche}}' },
      ],
      { niche: 'organic skincare' },
    );
    assert.match(composed.combinedSystemInstruction, /Stage 1: Research/);
    assert.match(composed.combinedSystemInstruction, /Stage 2: Pin Copy/);
    assert.match(composed.combinedPrompt, /Analyze organic skincare/);
    assert.match(composed.combinedPrompt, /Draft pin for organic skincare/);
    assert.deepEqual(composed.missingVariables, []);
  });
});

describe('Workflow DAG Engine', () => {
  it('computes parallel topological layers and rejects cycles', () => {
    const nodes = [
      { nodeKey: 'trigger', type: 'trigger', label: 'Trigger' },
      { nodeKey: 'article', type: 'article_generation', label: 'Article' },
      { nodeKey: 'pins', type: 'pin_generation', label: 'Pins' },
      { nodeKey: 'approve', type: 'approval', label: 'Approve' },
    ];
    const edges = [
      { sourceNodeKey: 'trigger', targetNodeKey: 'article' },
      { sourceNodeKey: 'trigger', targetNodeKey: 'pins' },
      { sourceNodeKey: 'article', targetNodeKey: 'approve' },
      { sourceNodeKey: 'pins', targetNodeKey: 'approve' },
    ];

    const layers = computeTopologicalLayers(nodes, edges);
    assert.deepEqual(layers[0], ['trigger']);
    assert.deepEqual(layers[1].sort(), ['article', 'pins']);
    assert.deepEqual(layers[2], ['approve']);

    assert.throws(
      () =>
        computeTopologicalLayers(nodes, [
          ...edges,
          { sourceNodeKey: 'approve', targetNodeKey: 'trigger' },
        ]),
      /circular dependency/i,
    );
  });

  it('evaluates branch conditions safely without eval', () => {
    const ctx = {
      quality: { score: 86, passed: true },
      trigger: { target_keyword: 'minimalist coffee ideas' },
    };
    assert.equal(evaluateConditionExpression('quality.score >= 80', ctx), true);
    assert.equal(evaluateConditionExpression('quality.score < 50', ctx), false);
    assert.equal(evaluateConditionExpression('quality.passed == true', ctx), true);
    assert.equal(evaluateConditionExpression('trigger.target_keyword contains coffee', ctx), true);
    assert.equal(evaluateConditionExpression('quality.passed', ctx), true);
  });

  it('applies output mappings from context paths', () => {
    const mapped = applyOutputMapping(
      {
        title: '{{article.title}}',
        summary: 'Pin for {{trigger.niche}}: {{article.title}}',
      },
      {
        trigger: { niche: 'home office' },
        article: { title: 'Desk Setup Guide' },
      },
    );
    assert.equal(mapped.title, 'Desk Setup Guide');
    assert.equal(mapped.summary, 'Pin for home office: Desk Setup Guide');
  });
});

describe('Adapter Dot-Path, Content Similarity & Pin SVG Renderer', () => {
  it('extracts nested JSON values via dot-path including array indices', () => {
    const payload = {
      choices: [{ message: { content: 'Hello from custom API' } }],
    };
    assert.equal(extractByDotPath(payload, 'choices.0.message.content'), 'Hello from custom API');
    assert.equal(extractByDotPath(payload, 'missing.path'), '');
  });

  it('strips HTML tags and computes Jaccard similarity for duplicate checks', () => {
    const clean = stripHtmlTags('<h1>Home Office</h1><script>evil()</script><p>Desk ideas &amp; tips</p>');
    assert.equal(clean, 'Home Office Desk ideas & tips');

    const high = computeTextSimilarity(
      'minimalist home office desk organization tips for small spaces',
      'minimalist home office desk organization ideas for small spaces',
    );
    const low = computeTextSimilarity(
      'minimalist home office desk organization tips',
      'vegan chocolate avocado smoothie recipe',
    );
    assert.ok(high > 0.6);
    assert.ok(low < 0.1);
  });

  it('renders valid XML-escaped 1000x1500 SVG pin markup for all layouts', () => {
    for (const layoutType of ['editorial_split', 'full_bleed_band', 'minimal_frame']) {
      const svg = buildPinSvgMarkup({
        width: 1000,
        height: 1500,
        backgroundColor: '#FFFFFF',
        accentColor: '#C81E3A',
        textColor: '#0F172A',
        fontFamily: 'Plus Jakarta Sans',
        layoutType,
        headline: 'Coffee & Tea <Bar> Ideas',
        supportingText: 'Organize your morning station effortlessly.',
        ctaText: 'Read Guide',
        websiteLabel: 'https://example.com',
        brandName: 'Brew & Co',
      });
      assert.ok(svg.startsWith('<svg'));
      assert.ok(svg.includes('width="1000" height="1500"'));
      assert.ok(svg.includes('Coffee &amp; Tea &lt;Bar&gt;'));
      assert.ok(svg.includes('>Ideas</text>'));
      assert.ok(!svg.includes('<Bar>'));
    }
  });
});
