import {
  sqliteTable,
  text,
  integer,
  real,
} from 'drizzle-orm/sqlite-core';

// 1. Users
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('admin'), // admin | editor | viewer
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 2. Sessions
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});

// 3. Global Settings
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 4. AI Providers
export const aiProviders = sqliteTable('ai_providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  protocol: text('protocol').notNull(), // openai_chat | openai_responses | anthropic_messages | google_gemini | custom_http
  baseUrl: text('base_url').notNull(),
  encryptedApiKey: text('encrypted_api_key'),
  maskedApiKey: text('masked_api_key'),
  isSystemEnv: integer('is_system_env', { mode: 'boolean' }).notNull().default(false),
  headersJson: text('headers_json').notNull().default('{}'),
  bodyTemplateJson: text('body_template_json').notNull().default('{}'),
  responsePath: text('response_path').default(''),
  temperature: real('temperature').notNull().default(0.7),
  maxTokens: integer('max_tokens').notNull().default(2048),
  topP: real('top_p').notNull().default(1.0),
  timeoutMs: integer('timeout_ms').notNull().default(30000),
  retryCount: integer('retry_count').notNull().default(2),
  streaming: integer('streaming', { mode: 'boolean' }).notNull().default(false),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  lastTestedAt: text('last_tested_at'),
  lastStatus: text('last_status'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 5. AI Models
export const aiModels = sqliteTable('ai_models', {
  id: text('id').primaryKey(),
  providerId: text('provider_id')
    .notNull()
    .references(() => aiProviders.id, { onDelete: 'cascade' }),
  modelIdentifier: text('model_identifier').notNull(),
  displayName: text('display_name').notNull(),
  capabilitiesJson: text('capabilities_json').notNull().default('["text"]'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull(),
});

// 6. MCP Servers
export const mcpServers = sqliteTable('mcp_servers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  transport: text('transport').notNull().default('streamable_http'), // streamable_http | sse | stdio
  authType: text('auth_type').notNull().default('none'), // none | bearer | api_key | custom_header
  encryptedAuth: text('encrypted_auth'),
  maskedAuth: text('masked_auth'),
  headersJson: text('headers_json').notNull().default('{}'),
  timeoutMs: integer('timeout_ms').notNull().default(20000),
  retryCount: integer('retry_count').notNull().default(1),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  status: text('status').notNull().default('disconnected'), // connected | disconnected | error
  lastConnectedAt: text('last_connected_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 7. MCP Tools
export const mcpTools = sqliteTable('mcp_tools', {
  id: text('id').primaryKey(),
  serverId: text('server_id')
    .notNull()
    .references(() => mcpServers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  inputSchemaJson: text('input_schema_json').notNull().default('{}'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  permissionLevel: text('permission_level').notNull().default('read'), // read | write | admin
  createdAt: text('created_at').notNull(),
});

// 8. Skills
export const skills = sqliteTable('skills', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  instructions: text('instructions').notNull(),
  format: text('format').notNull().default('skill_md'), // skill_md | markdown | json | zip | custom
  version: text('version').notNull().default('1.0.0'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  associatedToolsJson: text('associated_tools_json').notNull().default('[]'),
  associatedProviderId: text('associated_provider_id'),
  inputSchemaJson: text('input_schema_json').notNull().default('{}'),
  outputSchemaJson: text('output_schema_json').notNull().default('{}'),
  dependenciesJson: text('dependencies_json').notNull().default('[]'),
  conditionsJson: text('conditions_json').notNull().default('{}'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 9. Skill Versions
export const skillVersions = sqliteTable('skill_versions', {
  id: text('id').primaryKey(),
  skillId: text('skill_id')
    .notNull()
    .references(() => skills.id, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  instructions: text('instructions').notNull(),
  changelog: text('changelog').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

// 10. Prompts
export const prompts = sqliteTable('prompts', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull().default('general'),
  description: text('description').notNull().default(''),
  systemInstruction: text('system_instruction').notNull().default(''),
  template: text('template').notNull(),
  variablesJson: text('variables_json').notNull().default('[]'),
  taskType: text('task_type').notNull().default('general'),
  version: integer('version').notNull().default(1),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 11. Prompt Versions
export const promptVersions = sqliteTable('prompt_versions', {
  id: text('id').primaryKey(),
  promptId: text('prompt_id')
    .notNull()
    .references(() => prompts.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  systemInstruction: text('system_instruction').notNull().default(''),
  template: text('template').notNull(),
  variablesJson: text('variables_json').notNull().default('[]'),
  createdAt: text('created_at').notNull(),
});

// 12. Prompt Execution History
export const promptExecutions = sqliteTable('prompt_executions', {
  id: text('id').primaryKey(),
  promptId: text('prompt_id').references(() => prompts.id, { onDelete: 'set null' }),
  renderedPrompt: text('rendered_prompt').notNull(),
  output: text('output').notNull().default(''),
  modelUsed: text('model_used'),
  durationMs: integer('duration_ms').notNull().default(0),
  status: text('status').notNull().default('success'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
});

// 13. Websites
export const websites = sqliteTable('websites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  niche: text('niche').notNull().default(''),
  targetAudience: text('target_audience').notNull().default(''),
  brandVoice: text('brand_voice').notNull().default('Helpful, clear, practical'),
  country: text('country').notNull().default('United States'),
  language: text('language').notNull().default('English'),
  sitemapUrl: text('sitemap_url').default(''),
  rssUrl: text('rss_url').default(''),
  status: text('status').notNull().default('configured'),
  lastSyncedAt: text('last_synced_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 14. WordPress Connections
export const wordpressConnections = sqliteTable('wordpress_connections', {
  id: text('id').primaryKey(),
  websiteId: text('website_id')
    .notNull()
    .references(() => websites.id, { onDelete: 'cascade' }),
  restBaseUrl: text('rest_base_url').notNull(),
  username: text('username').notNull().default(''),
  encryptedAppPassword: text('encrypted_app_password'),
  maskedAppPassword: text('masked_app_password'),
  authType: text('auth_type').notNull().default('application_password'), // application_password | bearer | custom_header | public
  customHeadersJson: text('custom_headers_json').notNull().default('{}'),
  status: text('status').notNull().default('untested'),
  lastTestedAt: text('last_tested_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 15. Pinterest Accounts
export const pinterestAccounts = sqliteTable('pinterest_accounts', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  accountName: text('account_name').notNull(),
  username: text('username').notNull().default(''),
  accountType: text('account_type').notNull().default('BUSINESS'),
  encryptedAccessToken: text('encrypted_access_token'),
  encryptedRefreshToken: text('encrypted_refresh_token'),
  tokenExpiresAt: text('token_expires_at'),
  scopes: text('scopes').notNull().default(''),
  rateLimitRemaining: integer('rate_limit_remaining'),
  status: text('status').notNull().default('disconnected'), // connected | disconnected | expired | error
  lastSyncedAt: text('last_synced_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 16. Pinterest Boards
export const pinterestBoards = sqliteTable('pinterest_boards', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => pinterestAccounts.id, { onDelete: 'cascade' }),
  externalBoardId: text('external_board_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  privacy: text('privacy').notNull().default('PUBLIC'),
  pinCount: integer('pin_count').notNull().default(0),
  syncedAt: text('synced_at').notNull(),
});

// 17. Products (local content index for discovered posts/products)
export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  websiteId: text('website_id')
    .notNull()
    .references(() => websites.id, { onDelete: 'cascade' }),
  externalId: text('external_id').default(''),
  itemType: text('item_type').notNull().default('product'), // product | post | page | rss_item
  title: text('title').notNull(),
  slug: text('slug').notNull().default(''),
  url: text('url').notNull(),
  description: text('description').notNull().default(''),
  price: text('price').default(''),
  imageUrl: text('image_url').default(''),
  categoriesJson: text('categories_json').notNull().default('[]'),
  tagsJson: text('tags_json').notNull().default('[]'),
  contentHash: text('content_hash').notNull(),
  seoMetaJson: text('seo_meta_json').notNull().default('{}'),
  syncedAt: text('synced_at').notNull(),
});

// 18. Research Results
export const researchResults = sqliteTable('research_results', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  niche: text('niche').notNull(),
  targetAudience: text('target_audience').notNull().default(''),
  country: text('country').notNull().default('United States'),
  language: text('language').notNull().default('English'),
  seedKeywordsJson: text('seed_keywords_json').notNull().default('[]'),
  competitorUrlsJson: text('competitor_urls_json').notNull().default('[]'),
  topicsJson: text('topics_json').notNull().default('[]'),
  contentGapsJson: text('content_gaps_json').notNull().default('[]'),
  seasonalOpportunitiesJson: text('seasonal_opportunities_json').notNull().default('[]'),
  pinterestTopicsJson: text('pinterest_topics_json').notNull().default('[]'),
  dataSource: text('data_source').notNull().default('ai_estimate'), // ai_estimate | live_api | hybrid
  summary: text('summary').notNull().default(''),
  modelUsed: text('model_used'),
  createdAt: text('created_at').notNull(),
});

// 19. Keywords
export const keywords = sqliteTable('keywords', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  researchId: text('research_id').references(() => researchResults.id, { onDelete: 'cascade' }),
  keyword: text('keyword').notNull(),
  searchIntent: text('search_intent').notNull().default('informational'), // informational | commercial | transactional | inspirational
  isLongTail: integer('is_long_tail', { mode: 'boolean' }).notNull().default(false),
  dataSource: text('data_source').notNull().default('ai_estimate'), // ai_estimate | live_api
  opportunityScore: integer('opportunity_score').notNull().default(70),
  notes: text('notes').notNull().default(''),
  createdAt: text('created_at').notNull(),
});

// 20. Content Plans
export const contentPlans = sqliteTable('content_plans', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  topic: text('topic').notNull(),
  primaryKeyword: text('primary_keyword').notNull(),
  secondaryKeywordsJson: text('secondary_keywords_json').notNull().default('[]'),
  searchIntent: text('search_intent').notNull().default('informational'),
  targetAudience: text('target_audience').notNull().default(''),
  suggestedTitle: text('suggested_title').notNull(),
  contentFormat: text('content_format').notNull().default('guide'),
  outlineJson: text('outline_json').notNull().default('[]'),
  suggestedBoard: text('suggested_board').notNull().default(''),
  pinConceptsJson: text('pin_concepts_json').notNull().default('[]'),
  targetPublishDate: text('target_publish_date').notNull(),
  priority: text('priority').notNull().default('medium'), // high | medium | low
  status: text('status').notNull().default('planned'), // planned | approved | writing | published | archived
  articleId: text('article_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 21. Articles
export const articles = sqliteTable('articles', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  contentPlanId: text('content_plan_id').references(() => contentPlans.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  seoTitle: text('seo_title').notNull().default(''),
  metaDescription: text('meta_description').notNull().default(''),
  slug: text('slug').notNull().default(''),
  excerpt: text('excerpt').notNull().default(''),
  outlineJson: text('outline_json').notNull().default('[]'),
  contentMarkdown: text('content_markdown').notNull(),
  faqsJson: text('faqs_json').notNull().default('[]'),
  internalLinksJson: text('internal_links_json').notNull().default('[]'),
  imagePlacementsJson: text('image_placements_json').notNull().default('[]'),
  featuredImagePrompt: text('featured_image_prompt').notNull().default(''),
  categoriesJson: text('categories_json').notNull().default('[]'),
  tagsJson: text('tags_json').notNull().default('[]'),
  contentHash: text('content_hash').notNull(),
  duplicateWarning: text('duplicate_warning').default(''),
  status: text('status').notNull().default('draft'), // draft | approved | wp_draft | published
  wpPostId: text('wp_post_id'),
  wpPostUrl: text('wp_post_url'),
  modelUsed: text('model_used'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 22. Pin Design Templates
export const pinDesigns = sqliteTable('pin_designs', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  width: integer('width').notNull().default(1000),
  height: integer('height').notNull().default(1500),
  backgroundColor: text('background_color').notNull().default('#FFFFFF'),
  accentColor: text('accent_color').notNull().default('#C81E3A'),
  textColor: text('text_color').notNull().default('#0F172A'),
  fontFamily: text('font_family').notNull().default('Plus Jakarta Sans'),
  layoutType: text('layout_type').notNull().default('editorial_split'), // editorial_split | full_bleed_band | minimal_frame | listicle_card | product_spotlight
  overlayOpacity: real('overlay_opacity').notNull().default(0.45),
  showLogo: integer('show_logo', { mode: 'boolean' }).notNull().default(true),
  showUrl: integer('show_url', { mode: 'boolean' }).notNull().default(true),
  ctaText: text('cta_text').notNull().default('Read the full guide'),
  configJson: text('config_json').notNull().default('{}'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
});

// 23. Pin Assets
export const pinAssets = sqliteTable('pin_assets', {
  id: text('id').primaryKey(),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  articleId: text('article_id').references(() => articles.id, { onDelete: 'set null' }),
  productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
  designId: text('design_id').references(() => pinDesigns.id, { onDelete: 'set null' }),
  filename: text('filename').notNull(),
  storagePath: text('storage_path').notNull(),
  mimeType: text('mime_type').notNull().default('image/svg+xml'),
  width: integer('width').notNull().default(1000),
  height: integer('height').notNull().default(1500),
  sourceType: text('source_type').notNull().default('template_svg'), // template_svg | ai_image_api | mcp_image | uploaded
  promptUsed: text('prompt_used').default(''),
  createdAt: text('created_at').notNull(),
});

// 24. Pinterest Pins
export const pinterestPins = sqliteTable('pinterest_pins', {
  id: text('id').primaryKey(),
  accountId: text('account_id').references(() => pinterestAccounts.id, { onDelete: 'set null' }),
  boardId: text('board_id').references(() => pinterestBoards.id, { onDelete: 'set null' }),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  articleId: text('article_id').references(() => articles.id, { onDelete: 'set null' }),
  productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
  assetId: text('asset_id').references(() => pinAssets.id, { onDelete: 'set null' }),
  externalPinId: text('external_pin_id'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  altText: text('alt_text').notNull().default(''),
  destinationUrl: text('destination_url').notNull(),
  keywordsJson: text('keywords_json').notNull().default('[]'),
  suggestedBoard: text('suggested_board').notNull().default(''),
  contentHash: text('content_hash').notNull(),
  status: text('status').notNull().default('draft'), // draft | approved | scheduled | published | failed
  errorMessage: text('error_message'),
  publishedAt: text('published_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 25. Publishing Jobs
export const publishingJobs = sqliteTable('publishing_jobs', {
  id: text('id').primaryKey(),
  pinId: text('pin_id')
    .notNull()
    .references(() => pinterestPins.id, { onDelete: 'cascade' }),
  accountId: text('account_id').references(() => pinterestAccounts.id, { onDelete: 'set null' }),
  boardId: text('board_id').references(() => pinterestBoards.id, { onDelete: 'set null' }),
  scheduledFor: text('scheduled_for').notNull(),
  timezone: text('timezone').notNull().default('Asia/Karachi'),
  recurrenceRule: text('recurrence_rule').default('none'), // none | daily | weekly | custom
  minIntervalMinutes: integer('min_interval_minutes').notNull().default(180),
  status: text('status').notNull().default('queued'), // queued | running | completed | failed | cancelled | awaiting_approval
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  lastError: text('last_error'),
  executedAt: text('executed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 26. Workflows
export const workflows = sqliteTable('workflows', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  triggerType: text('trigger_type').notNull().default('manual'), // manual | schedule | new_wp_product | new_wp_post | webhook
  triggerConfigJson: text('trigger_config_json').notNull().default('{}'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  requireApproval: integer('require_approval', { mode: 'boolean' }).notNull().default(true),
  scheduleCron: text('schedule_cron').default(''),
  websiteId: text('website_id').references(() => websites.id, { onDelete: 'set null' }),
  accountId: text('account_id').references(() => pinterestAccounts.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// 27. Workflow Nodes
export const workflowNodes = sqliteTable('workflow_nodes', {
  id: text('id').primaryKey(),
  workflowId: text('workflow_id')
    .notNull()
    .references(() => workflows.id, { onDelete: 'cascade' }),
  nodeKey: text('node_key').notNull(),
  type: text('type').notNull(), // trigger | wordpress | research | content_plan | article | pin_design | seo | skill | prompt | mcp_tool | agent | condition | quality_check | approval | publish_pinterest | analytics | sub_workflow
  label: text('label').notNull(),
  configJson: text('config_json').notNull().default('{}'),
  positionX: integer('position_x').notNull().default(0),
  positionY: integer('position_y').notNull().default(0),
  timeoutMs: integer('timeout_ms').notNull().default(30000),
  retries: integer('retries').notNull().default(1),
  requireApproval: integer('require_approval', { mode: 'boolean' }).notNull().default(false),
});

// 28. Workflow Connections
export const workflowConnections = sqliteTable('workflow_connections', {
  id: text('id').primaryKey(),
  workflowId: text('workflow_id')
    .notNull()
    .references(() => workflows.id, { onDelete: 'cascade' }),
  sourceNodeKey: text('source_node_key').notNull(),
  targetNodeKey: text('target_node_key').notNull(),
  conditionExpr: text('condition_expr').default(''),
  outputMappingJson: text('output_mapping_json').notNull().default('{}'),
});

// 29. Workflow Executions
export const workflowExecutions = sqliteTable('workflow_executions', {
  id: text('id').primaryKey(),
  workflowId: text('workflow_id')
    .notNull()
    .references(() => workflows.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('running'), // running | waiting_approval | completed | failed | rejected
  triggerPayloadJson: text('trigger_payload_json').notNull().default('{}'),
  contextJson: text('context_json').notNull().default('{}'),
  nodeLogsJson: text('node_logs_json').notNull().default('[]'),
  waitingApprovalNodeKey: text('waiting_approval_node_key'),
  error: text('error'),
  startedAt: text('started_at').notNull(),
  completedAt: text('completed_at'),
});

// 30. Agent Configurations
export const agentConfigurations = sqliteTable('agent_configurations', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  providerId: text('provider_id'),
  modelIdentifier: text('model_identifier').default(''),
  systemPrompt: text('system_prompt').notNull(),
  skillIdsJson: text('skill_ids_json').notNull().default('[]'),
  mcpToolIdsJson: text('mcp_tool_ids_json').notNull().default('[]'),
  permissionsJson: text('permissions_json').notNull().default('{}'),
  temperature: real('temperature').notNull().default(0.7),
  maxTokens: integer('max_tokens').notNull().default(2048),
  timeoutMs: integer('timeout_ms').notNull().default(30000),
  memoryJson: text('memory_json').notNull().default('[]'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  updatedAt: text('updated_at').notNull(),
});

// 31. Agent Execution Logs
export const agentExecutionLogs = sqliteTable('agent_execution_logs', {
  id: text('id').primaryKey(),
  agentId: text('agent_id')
    .notNull()
    .references(() => agentConfigurations.id, { onDelete: 'cascade' }),
  workflowExecutionId: text('workflow_execution_id'),
  parentAgentId: text('parent_agent_id'),
  inputJson: text('input_json').notNull().default('{}'),
  outputJson: text('output_json').notNull().default('{}'),
  toolCallsJson: text('tool_calls_json').notNull().default('[]'),
  status: text('status').notNull().default('success'),
  durationMs: integer('duration_ms').notNull().default(0),
  error: text('error'),
  createdAt: text('created_at').notNull(),
});

// 32. Analytics
export const analytics = sqliteTable('analytics', {
  id: text('id').primaryKey(),
  accountId: text('account_id').references(() => pinterestAccounts.id, { onDelete: 'cascade' }),
  pinId: text('pin_id').references(() => pinterestPins.id, { onDelete: 'cascade' }),
  boardId: text('board_id').references(() => pinterestBoards.id, { onDelete: 'set null' }),
  metricDate: text('metric_date').notNull(),
  impressions: integer('impressions').notNull().default(0),
  saves: integer('saves').notNull().default(0),
  outboundClicks: integer('outbound_clicks').notNull().default(0),
  engagementRate: real('engagement_rate').notNull().default(0),
  dataSource: text('data_source').notNull().default('pinterest_api'),
  rawJson: text('raw_json').notNull().default('{}'),
  fetchedAt: text('fetched_at').notNull(),
});

// 33. API Usage
export const apiUsage = sqliteTable('api_usage', {
  id: text('id').primaryKey(),
  providerId: text('provider_id').references(() => aiProviders.id, { onDelete: 'set null' }),
  modelIdentifier: text('model_identifier').notNull(),
  taskType: text('task_type').notNull().default('general'),
  promptTokens: integer('prompt_tokens').notNull().default(0),
  completionTokens: integer('completion_tokens').notNull().default(0),
  totalTokens: integer('total_tokens').notNull().default(0),
  durationMs: integer('duration_ms').notNull().default(0),
  status: text('status').notNull().default('success'),
  error: text('error'),
  createdAt: text('created_at').notNull(),
});

// 34. Audit Logs
export const auditLogs = sqliteTable('audit_logs', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  resourceType: text('resource_type').notNull(),
  resourceId: text('resource_id').default(''),
  detailsJson: text('details_json').notNull().default('{}'),
  ipAddress: text('ip_address').default(''),
  createdAt: text('created_at').notNull(),
});
