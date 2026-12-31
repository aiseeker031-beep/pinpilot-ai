export type ExtensionCategory =
  | 'ai_provider'
  | 'mcp_adapter'
  | 'skill'
  | 'custom_tool'
  | 'search_provider'
  | 'image_provider'
  | 'cms_integration'
  | 'publishing_integration'
  | 'analytics_integration'
  | 'workflow_node';

export interface ExtensionManifest {
  id: string;
  name: string;
  version: string;
  category: ExtensionCategory;
  description: string;
  capabilities: string[];
  configSchema: Record<string, unknown>;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  permissions: string[];
  dependencies: string[];
  builtIn?: boolean;
}

export class ExtensionRegistry {
  private modules = new Map<string, ExtensionManifest>();

  register(manifest: ExtensionManifest): void {
    if (!manifest.id || !manifest.name || !manifest.version) {
      throw new Error('Extension manifest requires id, name, and version');
    }
    this.modules.set(manifest.id, { ...manifest });
  }

  unregister(id: string): boolean {
    return this.modules.delete(id);
  }

  get(id: string): ExtensionManifest | undefined {
    return this.modules.get(id);
  }

  list(category?: ExtensionCategory): ExtensionManifest[] {
    const all = Array.from(this.modules.values());
    return category ? all.filter((m) => m.category === category) : all;
  }

  discoverByCapability(capability: string): ExtensionManifest[] {
    return Array.from(this.modules.values()).filter((m) =>
      m.capabilities.includes(capability),
    );
  }

  /**
   * Resolves dependencies for a target extension ID in execution order.
   * Detects missing dependencies and circular dependency graphs.
   */
  resolveDependencies(targetId: string): ExtensionManifest[] {
    const visited = new Set<string>();
    const visiting = new Set<string>();
    const ordered: ExtensionManifest[] = [];

    const visit = (id: string, trail: string[]) => {
      if (visiting.has(id)) {
        throw new Error(
          `Circular extension dependency detected: ${[...trail, id].join(' -> ')}`,
        );
      }
      if (visited.has(id)) return;

      const mod = this.modules.get(id);
      if (!mod) {
        throw new Error(`Missing required extension dependency: ${id}`);
      }

      visiting.add(id);
      for (const dep of mod.dependencies) {
        visit(dep, [...trail, id]);
      }
      visiting.delete(id);
      visited.add(id);
      ordered.push(mod);
    };

    visit(targetId, []);
    return ordered;
  }
}

const BUILTIN_EXTENSIONS: ExtensionManifest[] = [
  {
    id: 'ext.ai.openai_chat',
    name: 'OpenAI-Compatible Chat Completions Adapter',
    version: '1.0.0',
    category: 'ai_provider',
    description: 'Supports OpenAI, OpenRouter, Groq, Together, Mistral, and Ollama /v1/chat/completions.',
    capabilities: ['text_generation', 'json_output', 'model_discovery', 'streaming'],
    configSchema: { type: 'object', required: ['baseUrl', 'model'] },
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' }, systemInstruction: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { text: { type: 'string' }, usage: { type: 'object' } } },
    permissions: ['network:outbound'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.ai.openai_responses',
    name: 'OpenAI Responses API Adapter',
    version: '1.0.0',
    category: 'ai_provider',
    description: 'Connects to /v1/responses endpoints using input/instructions structure.',
    capabilities: ['text_generation', 'json_output'],
    configSchema: { type: 'object', required: ['baseUrl', 'model'] },
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    permissions: ['network:outbound'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.ai.anthropic_messages',
    name: 'Anthropic Messages API Adapter',
    version: '1.0.0',
    category: 'ai_provider',
    description: 'Connects to Anthropic-compatible /v1/messages endpoints with x-api-key header.',
    capabilities: ['text_generation', 'json_output'],
    configSchema: { type: 'object', required: ['baseUrl', 'model'] },
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    permissions: ['network:outbound'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.ai.google_gemini',
    name: 'Google Gemini API Adapter',
    version: '1.0.0',
    category: 'ai_provider',
    description: 'Uses @google/genai Interactions API for server environment keys or Gemini REST API for custom providers.',
    capabilities: ['text_generation', 'json_output', 'reasoning'],
    configSchema: { type: 'object', required: ['model'] },
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    permissions: ['network:outbound'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.ai.custom_http',
    name: 'Custom HTTP JSON Adapter',
    version: '1.0.0',
    category: 'ai_provider',
    description: 'Connects to any arbitrary HTTP JSON LLM endpoint using template variables and dot-path extraction.',
    capabilities: ['text_generation', 'custom_headers', 'custom_body'],
    configSchema: { type: 'object', required: ['baseUrl', 'responsePath'] },
    inputSchema: { type: 'object', properties: { prompt: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { text: { type: 'string' } } },
    permissions: ['network:outbound'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.mcp.http_sse',
    name: 'MCP Streamable HTTP & SSE Transport',
    version: '1.0.0',
    category: 'mcp_adapter',
    description: 'JSON-RPC 2.0 client for MCP server discovery, tool listing, and sandboxed tool invocation.',
    capabilities: ['tool_discovery', 'tool_execution', 'streamable_http', 'sse'],
    configSchema: { type: 'object', required: ['url', 'transport'] },
    inputSchema: { type: 'object', properties: { toolName: { type: 'string' }, arguments: { type: 'object' } } },
    outputSchema: { type: 'object', properties: { content: { type: 'array' } } },
    permissions: ['network:outbound', 'mcp:invoke'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.cms.wordpress',
    name: 'WordPress REST API & Sitemap Connector',
    version: '1.0.0',
    category: 'cms_integration',
    description: 'Reads posts, products, categories, media, sitemaps, RSS feeds and manages WordPress drafts.',
    capabilities: ['cms_read', 'cms_draft', 'cms_publish', 'sitemap_discovery', 'rss_discovery'],
    configSchema: { type: 'object', required: ['restBaseUrl'] },
    inputSchema: { type: 'object', properties: { action: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { items: { type: 'array' } } },
    permissions: ['network:outbound', 'cms:write'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.image.pin_template_renderer',
    name: 'Local SVG Pin Template Renderer & Image API Bridge',
    version: '1.0.0',
    category: 'image_provider',
    description: 'Generates high-resolution 1000x1500 Pinterest graphics via configurable SVG templates or user-configured image APIs.',
    capabilities: ['pin_rendering', 'template_engine', 'openai_images_bridge'],
    configSchema: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } } },
    inputSchema: { type: 'object', properties: { headline: { type: 'string' }, designId: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { assetId: { type: 'string' }, url: { type: 'string' } } },
    permissions: ['storage:local'],
    dependencies: [],
    builtIn: true,
  },
  {
    id: 'ext.publish.pinterest_v5',
    name: 'Pinterest Official API v5 Publisher',
    version: '1.0.0',
    category: 'publishing_integration',
    description: 'Official Pinterest OAuth 2.0 + v5 Boards & Pins creation, updates, and deletion.',
    capabilities: ['oauth2', 'boards_crud', 'pins_crud'],
    configSchema: { type: 'object', required: ['accountId'] },
    inputSchema: { type: 'object', properties: { boardId: { type: 'string' }, title: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { externalPinId: { type: 'string' } } },
    permissions: ['network:outbound', 'pinterest:write'],
    dependencies: ['ext.image.pin_template_renderer'],
    builtIn: true,
  },
  {
    id: 'ext.analytics.pinterest_v5',
    name: 'Pinterest Official Analytics v5 Sync',
    version: '1.0.0',
    category: 'analytics_integration',
    description: 'Fetches real account-level and pin-level impressions, saves, and outbound clicks from Pinterest v5.',
    capabilities: ['account_analytics', 'pin_analytics'],
    configSchema: { type: 'object', required: ['accountId'] },
    inputSchema: { type: 'object', properties: { startDate: { type: 'string' }, endDate: { type: 'string' } } },
    outputSchema: { type: 'object', properties: { metrics: { type: 'array' } } },
    permissions: ['network:outbound', 'pinterest:read'],
    dependencies: ['ext.publish.pinterest_v5'],
    builtIn: true,
  },
  {
    id: 'ext.workflow.dag_runner',
    name: 'DAG Workflow & Approval Engine',
    version: '1.0.0',
    category: 'workflow_node',
    description: 'Executes nested workflows with parallel layers, conditional edges, output mapping, and approval gates.',
    capabilities: ['dag_execution', 'approval_gate', 'sub_workflow', 'conditional_branch'],
    configSchema: { type: 'object' },
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    permissions: ['workflow:execute'],
    dependencies: ['ext.ai.google_gemini', 'ext.mcp.http_sse'],
    builtIn: true,
  },
];

const globalReg = globalThis as typeof globalThis & {
  __pinpilotExtensionRegistry?: ExtensionRegistry;
};

export function getExtensionRegistry(): ExtensionRegistry {
  if (!globalReg.__pinpilotExtensionRegistry) {
    const reg = new ExtensionRegistry();
    for (const ext of BUILTIN_EXTENSIONS) {
      reg.register(ext);
    }
    globalReg.__pinpilotExtensionRegistry = reg;
  }
  return globalReg.__pinpilotExtensionRegistry;
}
