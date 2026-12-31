import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '@/db/schema';
import { newId } from '@/lib/security/crypto';

export type PinPilotDb = BetterSQLite3Database<typeof schema>;

const globalDb = globalThis as typeof globalThis & {
  __pinpilotSqlite?: Database.Database;
  __pinpilotDrizzle?: PinPilotDb;
  __pinpilotInitialized?: boolean;
};

export function getDataDir(): string {
  const dir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getUploadsDir(): string {
  const dir = path.join(getDataDir(), 'uploads', 'pins');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getDbFilePath(): string {
  const custom = process.env['SQLITE_DB_PATH'];
  if (custom && custom.trim().length > 0) {
    const resolved = path.resolve(custom.trim());
    const parent = path.dirname(resolved);
    if (!fs.existsSync(parent)) {
      fs.mkdirSync(parent, { recursive: true });
    }
    return resolved;
  }
  return path.join(getDataDir(), 'pinpilot.db');
}

function runMigrations(sqlite: Database.Database): void {
  const migrationPath = path.resolve(process.cwd(), 'db', 'migrations', '0001_initial.sql');
  const sql = fs.readFileSync(migrationPath, 'utf8');
  sqlite.exec(sql);
  const existing = sqlite
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('0001_initial');
  if (!existing) {
    sqlite
      .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run('0001_initial', new Date().toISOString());
  }
}

function seedDefaults(db: PinPilotDb): void {
  const now = new Date().toISOString();

  // 1. Default global settings
  const existingGlobal = db.select().from(schema.settings).all();
  if (existingGlobal.length === 0) {
    const defaultSettings = {
      defaultProviderId: 'prov_system_gemini',
      defaultModel: 'gemini-3.5-flash-lite',
      taskModels: {
        research: { providerId: 'prov_system_gemini', model: 'gemini-3.5-flash-lite' },
        article_writing: { providerId: 'prov_system_gemini', model: 'gemini-3.5-flash-lite' },
        seo: { providerId: 'prov_system_gemini', model: 'gemini-3.5-flash-lite' },
        image_prompt: { providerId: 'prov_system_gemini', model: 'gemini-3.5-flash-lite' },
        content_rewriting: { providerId: 'prov_system_gemini', model: 'gemini-3.5-flash-lite' },
      },
      timezone: 'Asia/Karachi',
      dailyPinLimit: 15,
      minIntervalMinutes: 180,
      requireApprovalByDefault: true,
      allowAutoRepublish: false,
      defaultTimeoutMs: 30000,
      defaultRetries: 2,
      maxExecutionSteps: 30,
      storageDriver: 'local_fs',
      notifications: {
        onFailure: true,
        onApprovalRequired: true,
        onPublishSuccess: true,
      },
    };
    db.insert(schema.settings)
      .values({
        key: 'automation_global',
        valueJson: JSON.stringify(defaultSettings),
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  // 2. Built-in Gemini Provider (uses server-side GEMINI_API_KEY automatically; zero hardcoded key)
  const existingProviders = db.select().from(schema.aiProviders).all();
  if (existingProviders.length === 0) {
    db.insert(schema.aiProviders)
      .values({
        id: 'prov_system_gemini',
        name: 'Google Gemini (Server Environment)',
        protocol: 'google_gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        encryptedApiKey: null,
        maskedApiKey: process.env['GEMINI_API_KEY'] ? 'Server Secret Configured' : 'Not Configured',
        isSystemEnv: true,
        headersJson: '{}',
        bodyTemplateJson: '{}',
        responsePath: '',
        temperature: 0.7,
        maxTokens: 2048,
        topP: 1.0,
        timeoutMs: 25000,
        retryCount: 1,
        streaming: true,
        enabled: true,
        isDefault: true,
        lastStatus: process.env['GEMINI_API_KEY'] ? 'ready' : 'missing_env',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();

    db.insert(schema.aiModels)
      .values([
        {
          id: 'mod_gemini_flash_lite',
          providerId: 'prov_system_gemini',
          modelIdentifier: 'gemini-3.5-flash-lite',
          displayName: 'Gemini 3.5 Flash Lite (Fast Text & JSON)',
          capabilitiesJson: JSON.stringify(['text', 'json']),
          isDefault: true,
          enabled: true,
          createdAt: now,
        },
        {
          id: 'mod_gemini_helium',
          providerId: 'prov_system_gemini',
          modelIdentifier: 'gemini-helium',
          displayName: 'Gemini Helium (Reasoning)',
          capabilitiesJson: JSON.stringify(['text', 'json', 'reasoning']),
          isDefault: false,
          enabled: true,
          createdAt: now,
        },
      ])
      .onConflictDoNothing()
      .run();
  }

  // 3. Seed 10 Specialized AI Agents
  const existingAgents = db.select().from(schema.agentConfigurations).all();
  if (existingAgents.length === 0) {
    const defaultAgents = [
      {
        id: 'agent_research',
        slug: 'research-agent',
        name: 'Research Agent',
        role: 'Discovers profitable Pinterest niches, audience angles, seasonal topics, and content gaps.',
        systemPrompt:
          'You are a Pinterest Niche & Trend Research Specialist. Distinguish clearly between verified API metrics and AI-estimated opportunity assessments. Never fabricate live search volumes.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: true, canPublish: false }),
      },
      {
        id: 'agent_keyword',
        slug: 'keyword-agent',
        name: 'Keyword Agent',
        role: 'Generates high-intent Pinterest long-tail keywords, search intent classifications, and semantic clusters.',
        systemPrompt:
          'You are a Pinterest Keyword Strategist. Produce long-tail keywords grouped by informational, commercial, transactional, and inspirational intent without inventing fake numeric search volumes.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: true, canPublish: false }),
      },
      {
        id: 'agent_planner',
        slug: 'content-planner-agent',
        name: 'Content Planner Agent',
        role: 'Builds structured editorial calendars mapping topics, outlines, target boards, and pin concepts.',
        systemPrompt:
          'You are an Editorial Content Planner for Pinterest and SEO blogs. Create balanced calendars aligned with season, country, audience pain points, and board taxonomy.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: false, canPublish: false }),
      },
      {
        id: 'agent_writer',
        slug: 'article-writer-agent',
        name: 'Article Writer Agent',
        role: 'Drafts long-form, original, SEO-structured articles with FAQs, excerpts, and internal link ideas.',
        systemPrompt:
          'You are a Senior Editorial Writer. Produce helpful, clear, well-structured Markdown articles with strong headings, practical examples, and accurate FAQs tailored to the brand voice.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: true, canPublish: false }),
      },
      {
        id: 'agent_seo',
        slug: 'seo-agent',
        name: 'SEO Agent',
        role: 'Optimizes Pinterest titles, pin descriptions, alt text, board categorization, and meta descriptions.',
        systemPrompt:
          'You are a Pinterest SEO Specialist. Write natural, click-worthy titles under 100 characters, keyword-rich descriptions under 500 characters, and accessible alt text.',
        permissionsJson: JSON.stringify({ canDelegate: false, canUseMcp: false, canPublish: false }),
      },
      {
        id: 'agent_image_prompt',
        slug: 'image-prompt-agent',
        name: 'Image Prompt Agent',
        role: 'Crafts art-directed vertical 2:3 image generation prompts optimized for Pinterest visual discovery.',
        systemPrompt:
          'You are a Creative Director for Pinterest visuals. Craft crisp, vertical 2:3 composition prompts specifying lighting, negative space for typography, and authentic subject detail.',
        permissionsJson: JSON.stringify({ canDelegate: false, canUseMcp: true, canPublish: false }),
      },
      {
        id: 'agent_pin_designer',
        slug: 'pin-designer-agent',
        name: 'Pin Designer Agent',
        role: 'Selects typography, color hierarchy, CTA copy, and template variations for multi-pin testing.',
        systemPrompt:
          'You are a Pinterest Graphic Designer. Produce 3 distinct headline, subtitle, and CTA copy variations designed for 1000x1500 vertical Pinterest templates.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: false, canPublish: false }),
      },
      {
        id: 'agent_publisher',
        slug: 'pinterest-publisher-agent',
        name: 'Pinterest Publisher Agent',
        role: 'Validates pin metadata, board routing, interval spacing, and approval gates before publishing.',
        systemPrompt:
          'You are a Pinterest Operations Publisher. Verify destination URLs, alt text, board matches, and approval requirements. Never publish without explicit user permission.',
        permissionsJson: JSON.stringify({ canDelegate: false, canUseMcp: true, canPublish: true }),
      },
      {
        id: 'agent_analytics',
        slug: 'analytics-agent',
        name: 'Analytics Agent',
        role: 'Interprets real Pinterest impressions, saves, outbound clicks, and board-level engagement metrics.',
        systemPrompt:
          'You are a Marketing Data Analyst. Analyze ONLY real recorded metrics from the database and Pinterest API. Clearly state when metrics are unavailable.',
        permissionsJson: JSON.stringify({ canDelegate: false, canUseMcp: true, canPublish: false }),
      },
      {
        id: 'agent_optimization',
        slug: 'optimization-agent',
        name: 'Optimization Agent',
        role: 'Recommends title rewrites, keyword shifts, cadence changes, and fresh pin variations from real data.',
        systemPrompt:
          'You are a Growth Optimization Strategist. Recommend concrete improvements for weak-performing pins and boards. Never auto-republish without explicit user authorization.',
        permissionsJson: JSON.stringify({ canDelegate: true, canUseMcp: false, canPublish: false }),
      },
    ];

    db.insert(schema.agentConfigurations)
      .values(
        defaultAgents.map((a) => ({
          ...a,
          providerId: 'prov_system_gemini',
          modelIdentifier: 'gemini-3.5-flash-lite',
          skillIdsJson: '[]',
          mcpToolIdsJson: '[]',
          temperature: 0.7,
          maxTokens: 2048,
          timeoutMs: 30000,
          memoryJson: '[]',
          enabled: true,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .run();
  }

  // 4. Seed Default Skills (forming the exact Pinterest skill chain!)
  const existingSkills = db.select().from(schema.skills).all();
  if (existingSkills.length === 0) {
    const defaultSkills = [
      {
        id: 'skill_pinterest_research',
        slug: 'pinterest-research',
        name: 'Pinterest Research Skill',
        description: 'Identifies audience interests, seasonal opportunities, and high-intent topic clusters.',
        instructions:
          'Analyze the supplied niche, website, and target audience. Identify 5 actionable Pinterest topic opportunities, seasonal timing notes, and content gaps. Clearly label AI estimates.',
        dependenciesJson: '[]',
      },
      {
        id: 'skill_keyword_research',
        slug: 'keyword-research',
        name: 'Keyword Research Skill',
        description: 'Expands research topics into long-tail Pinterest search queries with intent classification.',
        instructions:
          'Using the topic opportunities from prior research, generate 10 long-tail Pinterest keywords classified by intent (informational, commercial, transactional, inspirational).',
        dependenciesJson: JSON.stringify(['pinterest-research']),
      },
      {
        id: 'skill_content_planning',
        slug: 'content-planning',
        name: 'Content Planning Skill',
        description: 'Converts prioritized keywords into structured blog outlines and board-mapped pin plans.',
        instructions:
          'Transform the top keywords into a structured article title, H2/H3 outline, suggested Pinterest board name, and 3 distinct pin angles.',
        dependenciesJson: JSON.stringify(['keyword-research']),
      },
      {
        id: 'skill_article_writing',
        slug: 'article-writing',
        name: 'Article Writing Skill',
        description: 'Drafts comprehensive, original SEO Markdown articles with FAQ and excerpt metadata.',
        instructions:
          'Write a practical, reader-first Markdown article following the planned outline. Include SEO title, meta description, excerpt, FAQs, and internal link recommendations.',
        dependenciesJson: JSON.stringify(['content-planning']),
      },
      {
        id: 'skill_pinterest_seo',
        slug: 'pinterest-seo',
        name: 'Pinterest SEO Skill',
        description: 'Generates Pinterest-compliant pin titles, keyword-rich descriptions, and accessible alt text.',
        instructions:
          'Create an engaging Pin Title (max 100 chars), natural Pin Description (max 450 chars with primary & secondary keywords), and descriptive Alt Text for screen readers.',
        dependenciesJson: JSON.stringify(['article-writing']),
      },
      {
        id: 'skill_pin_creation',
        slug: 'pin-creation',
        name: 'Pin Creation Skill',
        description: 'Produces 3 visual pin layout variations with headlines, supporting lines, and CTA copy.',
        instructions:
          'Generate 3 distinct 1000x1500 Pinterest visual copy variations (Editorial Split, Bold Listicle, Minimal Spotlight), each with a punchy headline, supporting text, and CTA.',
        dependenciesJson: JSON.stringify(['pinterest-seo']),
      },
    ];

    for (const s of defaultSkills) {
      db.insert(schema.skills)
        .values({
          ...s,
          format: 'skill_md',
          version: '1.0.0',
          enabled: true,
          associatedToolsJson: '[]',
          associatedProviderId: 'prov_system_gemini',
          inputSchemaJson: JSON.stringify({ type: 'object', properties: { topic: { type: 'string' } } }),
          outputSchemaJson: JSON.stringify({ type: 'object', properties: { summary: { type: 'string' } } }),
          conditionsJson: '{}',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();

      db.insert(schema.skillVersions)
        .values({
          id: newId('sv'),
          skillId: s.id,
          version: '1.0.0',
          instructions: s.instructions,
          changelog: 'Initial built-in skill definition',
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
  }

  // 5. Seed Default Prompts
  const existingPrompts = db.select().from(schema.prompts).all();
  if (existingPrompts.length === 0) {
    const defaultPrompts = [
      {
        id: 'prompt_pin_seo',
        name: 'Pinterest Pin SEO Metadata',
        category: 'seo',
        description: 'Generates pin title, SEO description, and accessible alt text from a product or article.',
        systemInstruction:
          'You are a Pinterest SEO copywriter. Return clean, natural copy without hashtag spam.',
        template:
          'Website: {{website_url}}\nProduct/Topic: {{product_name}}\nPrimary Keyword: {{target_keyword}}\nTarget Audience: {{target_audience}}\nBrand Voice: {{brand_voice}}\nDestination URL: {{destination_url}}\n\nWrite:\n1. Pin Title (under 90 chars)\n2. Pin Description (2-3 sentences naturally including the primary keyword)\n3. Accessible Alt Text',
        variablesJson: JSON.stringify([
          'website_url',
          'product_name',
          'target_keyword',
          'target_audience',
          'brand_voice',
          'destination_url',
        ]),
        taskType: 'seo',
      },
      {
        id: 'prompt_article_draft',
        name: 'Long-Form SEO Article Blueprint',
        category: 'writing',
        description: 'Creates a structured Markdown article tailored for Pinterest traffic conversion.',
        systemInstruction:
          'You are an expert editorial writer creating practical, scannable guides.',
        template:
          'Write a helpful article for {{website_url}} targeting "{{target_keyword}}" for {{target_audience}}.\nBrand voice: {{brand_voice}}.\nInclude an engaging introduction, clear H2/H3 headings, actionable steps, and 3 concise FAQs.',
        variablesJson: JSON.stringify([
          'website_url',
          'target_keyword',
          'target_audience',
          'brand_voice',
        ]),
        taskType: 'article_writing',
      },
      {
        id: 'prompt_pin_rewrite',
        name: 'Fresh Pin Angle Rewriter',
        category: 'optimization',
        description: 'Rewrites an existing pin description into 3 fresh angles for A/B testing.',
        systemInstruction: 'You optimize Pinterest copy for higher outbound click-through rate.',
        template:
          'Original Pin Description:\n{{pin_description}}\nTarget Keyword: {{target_keyword}}\nAudience: {{target_audience}}\n\nProduce 3 distinct fresh variations focusing on curiosity, step-by-step clarity, and quick benefit.',
        variablesJson: JSON.stringify(['pin_description', 'target_keyword', 'target_audience']),
        taskType: 'content_rewriting',
      },
    ];

    for (const p of defaultPrompts) {
      db.insert(schema.prompts)
        .values({
          ...p,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .run();

      db.insert(schema.promptVersions)
        .values({
          id: newId('pv'),
          promptId: p.id,
          version: 1,
          systemInstruction: p.systemInstruction,
          template: p.template,
          variablesJson: p.variablesJson,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
    }
  }

  // 6. Seed Default Pin Design Templates (1000x1500 Pinterest standard)
  const existingDesigns = db.select().from(schema.pinDesigns).all();
  if (existingDesigns.length === 0) {
    db.insert(schema.pinDesigns)
      .values([
        {
          id: 'design_editorial_split',
          name: 'Editorial Split (1000×1500)',
          width: 1000,
          height: 1500,
          backgroundColor: '#FFFFFF',
          accentColor: '#C81E3A',
          textColor: '#0F172A',
          fontFamily: 'Plus Jakarta Sans',
          layoutType: 'editorial_split',
          overlayOpacity: 0.35,
          showLogo: true,
          showUrl: true,
          ctaText: 'Read the full guide',
          configJson: JSON.stringify({ badgeText: 'STEP-BY-STEP GUIDE', borderStyle: 'hairline' }),
          isDefault: true,
          createdAt: now,
        },
        {
          id: 'design_dark_band',
          name: 'Full-Bleed Center Band (1000×1500)',
          width: 1000,
          height: 1500,
          backgroundColor: '#0F172A',
          accentColor: '#E11D48',
          textColor: '#F8FAFC',
          fontFamily: 'Plus Jakarta Sans',
          layoutType: 'full_bleed_band',
          overlayOpacity: 0.65,
          showLogo: true,
          showUrl: true,
          ctaText: 'Save for later',
          configJson: JSON.stringify({ bandOpacity: 0.9 }),
          isDefault: false,
          createdAt: now,
        },
        {
          id: 'design_minimal_frame',
          name: 'Minimal Studio Frame (1000×1500)',
          width: 1000,
          height: 1500,
          backgroundColor: '#F8FAFC',
          accentColor: '#1E293B',
          textColor: '#0F172A',
          fontFamily: 'DM Sans',
          layoutType: 'minimal_frame',
          overlayOpacity: 0.2,
          showLogo: true,
          showUrl: true,
          ctaText: 'Explore the collection',
          configJson: JSON.stringify({ framePadding: 64 }),
          isDefault: false,
          createdAt: now,
        },
      ])
      .onConflictDoNothing()
      .run();
  }

  // 7. Seed Working Sample Workflows
  const existingWorkflows = db.select().from(schema.workflows).all();
  if (existingWorkflows.length === 0) {
    const wfId = 'wf_product_to_pinterest';
    db.insert(schema.workflows)
      .values({
        id: wfId,
        name: 'Product to Pinterest Campaign (With Approval Gate)',
        description:
          'Researches product keywords, writes SEO pin copy, generates 3 pin design variations, runs quality validation, pauses for human approval, and prepares scheduled publication.',
        triggerType: 'manual',
        triggerConfigJson: JSON.stringify({
          sampleInput: {
            product_name: 'Minimalist Ceramic Pour-Over Coffee Set',
            target_keyword: 'minimalist pour over coffee setup',
            target_audience: 'Home coffee enthusiasts and minimalist kitchen designers',
            destination_url: 'https://example.com/ceramic-pour-over-set',
            website_url: 'https://example.com',
          },
        }),
        enabled: true,
        requireApproval: true,
        scheduleCron: '0 9 * * 1,3,5',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .run();

    const nodes = [
      {
        id: 'wn_1',
        workflowId: wfId,
        nodeKey: 'trigger',
        type: 'trigger',
        label: 'Trigger: Product Input',
        configJson: JSON.stringify({ source: 'manual_or_wp_product' }),
        positionX: 40,
        positionY: 80,
        timeoutMs: 10000,
        retries: 0,
        requireApproval: false,
      },
      {
        id: 'wn_2',
        workflowId: wfId,
        nodeKey: 'keyword_research',
        type: 'skill',
        label: 'Research Product Keywords',
        configJson: JSON.stringify({ skillSlug: 'keyword-research' }),
        positionX: 280,
        positionY: 80,
        timeoutMs: 30000,
        retries: 1,
        requireApproval: false,
      },
      {
        id: 'wn_3',
        workflowId: wfId,
        nodeKey: 'seo_copy',
        type: 'prompt',
        label: 'Generate SEO Pin Metadata',
        configJson: JSON.stringify({ promptId: 'prompt_pin_seo' }),
        positionX: 520,
        positionY: 80,
        timeoutMs: 30000,
        retries: 1,
        requireApproval: false,
      },
      {
        id: 'wn_4',
        workflowId: wfId,
        nodeKey: 'pin_variations',
        type: 'pin_design',
        label: 'Generate 3 Pin Variations',
        configJson: JSON.stringify({ variations: 3, designIds: ['design_editorial_split', 'design_dark_band', 'design_minimal_frame'] }),
        positionX: 760,
        positionY: 80,
        timeoutMs: 30000,
        retries: 1,
        requireApproval: false,
      },
      {
        id: 'wn_5',
        workflowId: wfId,
        nodeKey: 'quality_check',
        type: 'quality_check',
        label: 'Quality & Compliance Check',
        configJson: JSON.stringify({ maxTitleLen: 100, requireUrl: true, requireAltText: true }),
        positionX: 280,
        positionY: 260,
        timeoutMs: 10000,
        retries: 0,
        requireApproval: false,
      },
      {
        id: 'wn_6',
        workflowId: wfId,
        nodeKey: 'user_approval',
        type: 'approval',
        label: 'User Approval Gate',
        configJson: JSON.stringify({ message: 'Review generated SEO copy and 3 pin designs before queueing.' }),
        positionX: 520,
        positionY: 260,
        timeoutMs: 10000,
        retries: 0,
        requireApproval: true,
      },
      {
        id: 'wn_7',
        workflowId: wfId,
        nodeKey: 'queue_pin',
        type: 'publish_pinterest',
        label: 'Create Draft / Queue Pin',
        configJson: JSON.stringify({ mode: 'draft_or_schedule', timezone: 'Asia/Karachi' }),
        positionX: 760,
        positionY: 260,
        timeoutMs: 25000,
        retries: 1,
        requireApproval: false,
      },
    ];

    db.insert(schema.workflowNodes).values(nodes).onConflictDoNothing().run();

    const conns = [
      { id: 'wc_1', workflowId: wfId, sourceNodeKey: 'trigger', targetNodeKey: 'keyword_research' },
      { id: 'wc_2', workflowId: wfId, sourceNodeKey: 'keyword_research', targetNodeKey: 'seo_copy' },
      { id: 'wc_3', workflowId: wfId, sourceNodeKey: 'seo_copy', targetNodeKey: 'pin_variations' },
      { id: 'wc_4', workflowId: wfId, sourceNodeKey: 'pin_variations', targetNodeKey: 'quality_check' },
      { id: 'wc_5', workflowId: wfId, sourceNodeKey: 'quality_check', targetNodeKey: 'user_approval' },
      { id: 'wc_6', workflowId: wfId, sourceNodeKey: 'user_approval', targetNodeKey: 'queue_pin' },
    ];
    db.insert(schema.workflowConnections)
      .values(conns.map((c) => ({ ...c, conditionExpr: '', outputMappingJson: '{}' })))
      .onConflictDoNothing()
      .run();
  }
}

export function getSqlite(): Database.Database {
  if (!globalDb.__pinpilotSqlite) {
    const dbPath = getDbFilePath();
    const sqlite = new Database(dbPath);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    globalDb.__pinpilotSqlite = sqlite;
  }
  if (!globalDb.__pinpilotInitialized) {
    runMigrations(globalDb.__pinpilotSqlite);
    const drizzleInstance = drizzle(globalDb.__pinpilotSqlite, { schema });
    globalDb.__pinpilotDrizzle = drizzleInstance;
    seedDefaults(drizzleInstance);
    globalDb.__pinpilotInitialized = true;
  }
  return globalDb.__pinpilotSqlite;
}

export function getDb(): PinPilotDb {
  getSqlite();
  return globalDb.__pinpilotDrizzle!;
}

/**
 * Creates a safe consistent SQLite backup file in /data/backups/ and returns its buffer & metadata.
 */
export function createDatabaseBackup(): { filename: string; bytes: Buffer; createdAt: string } {
  const sqlite = getSqlite();
  const backupsDir = path.join(getDataDir(), 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `pinpilot-backup-${timestamp}.db`;
  const targetPath = path.join(backupsDir, filename);
  // Flush WAL into main DB file before copying snapshot
  sqlite.pragma('wal_checkpoint(TRUNCATE)');
  const srcPath = getDbFilePath();
  fs.copyFileSync(srcPath, targetPath);
  const bytes = fs.readFileSync(targetPath);
  return { filename, bytes, createdAt: new Date().toISOString() };
}
