import { GoogleGenAI } from '@google/genai';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { aiProviders, aiModels, apiUsage, settings } from '@/db/schema';
import { decryptSecret, newId } from '@/lib/security/crypto';
import { assertSafeOutboundUrl } from '@/lib/security/ssrf';

export type AiProtocol =
  | 'openai_chat'
  | 'openai_responses'
  | 'anthropic_messages'
  | 'google_gemini'
  | 'custom_http';

export interface AiCompletionRequest {
  providerId?: string;
  model?: string;
  taskType?: 'research' | 'article_writing' | 'seo' | 'image_prompt' | 'content_rewriting' | 'general';
  systemInstruction?: string;
  prompt: string;
  expectJson?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface AiCompletionResponse {
  text: string;
  providerId: string;
  providerName: string;
  model: string;
  protocol: AiProtocol;
  durationMs: number;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
}

export function extractByDotPath(obj: unknown, dotPath: string): string {
  if (!dotPath.trim()) {
    return typeof obj === 'string' ? obj : JSON.stringify(obj);
  }
  const parts = dotPath.split('.').map((p) => p.trim()).filter(Boolean);
  let current: unknown = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return '';
    if (Array.isArray(current)) {
      const idx = Number(part);
      current = Number.isInteger(idx) ? current[idx] : undefined;
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[part];
    } else {
      return '';
    }
  }
  if (typeof current === 'string') return current;
  if (current === null || current === undefined) return '';
  return JSON.stringify(current);
}

function interpolateTemplateValue(
  value: unknown,
  vars: Record<string, unknown>,
): unknown {
  if (typeof value === 'string') {
    if (value === '{{prompt}}') return vars.prompt;
    if (value === '{{system}}') return vars.system;
    if (value === '{{model}}') return vars.model;
    if (value === '{{temperature}}') return vars.temperature;
    if (value === '{{max_tokens}}') return vars.max_tokens;
    return value
      .replace(/\{\{prompt\}\}/g, String(vars.prompt ?? ''))
      .replace(/\{\{system\}\}/g, String(vars.system ?? ''))
      .replace(/\{\{model\}\}/g, String(vars.model ?? ''));
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateTemplateValue(item, vars));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolateTemplateValue(v, vars);
    }
    return out;
  }
  return value;
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  retryCount: number,
): Promise<Response> {
  let lastError: Error | null = null;
  const maxAttempts = Math.max(1, Math.min(4, retryCount + 1));
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(2000, timeoutMs));
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      if (res.status >= 500 || res.status === 429) {
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }
  throw lastError || new Error('Outbound AI provider request failed');
}

export function resolveProviderAndModel(req: {
  providerId?: string;
  model?: string;
  taskType?: string;
}): {
  provider: typeof aiProviders.$inferSelect;
  modelIdentifier: string;
} {
  const db = getDb();
  let chosenProviderId = req.providerId;
  let chosenModel = req.model;

  // Check task-specific model assignment in settings
  if (!chosenProviderId || !chosenModel) {
    const globalRow = db.select().from(settings).where(eq(settings.key, 'automation_global')).get();
    if (globalRow) {
      try {
        const parsed = JSON.parse(globalRow.valueJson) as {
          defaultProviderId?: string;
          defaultModel?: string;
          taskModels?: Record<string, { providerId?: string; model?: string }>;
        };
        if (req.taskType && parsed.taskModels?.[req.taskType]) {
          chosenProviderId ||= parsed.taskModels[req.taskType].providerId;
          chosenModel ||= parsed.taskModels[req.taskType].model;
        }
        chosenProviderId ||= parsed.defaultProviderId;
        chosenModel ||= parsed.defaultModel;
      } catch {
        // Ignore malformed settings json
      }
    }
  }

  let provider = chosenProviderId
    ? db.select().from(aiProviders).where(eq(aiProviders.id, chosenProviderId)).get()
    : undefined;

  if (!provider || !provider.enabled) {
    const allEnabled = db.select().from(aiProviders).where(eq(aiProviders.enabled, true)).all();
    provider = allEnabled.find((p) => p.isDefault) || allEnabled[0];
  }

  if (!provider) {
    throw new Error('No enabled AI provider configured. Add an AI provider in Settings.');
  }

  if (!chosenModel) {
    const models = db.select().from(aiModels).where(eq(aiModels.providerId, provider.id)).all();
    const enabledModels = models.filter((m) => m.enabled);
    chosenModel =
      enabledModels.find((m) => m.isDefault)?.modelIdentifier ||
      enabledModels[0]?.modelIdentifier ||
      'gemini-3.5-flash-lite';
  }

  return { provider, modelIdentifier: chosenModel };
}

function getProviderApiKey(provider: typeof aiProviders.$inferSelect): string | null {
  if (provider.isSystemEnv && provider.protocol === 'google_gemini') {
    const envKey = process.env['GEMINI_API_KEY'];
    if (envKey && envKey !== 'MY_GEMINI_API_KEY') return envKey;
    return null;
  }
  return decryptSecret(provider.encryptedApiKey);
}

function recordApiUsage(entry: {
  providerId: string;
  modelIdentifier: string;
  taskType: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs: number;
  status: 'success' | 'error';
  error?: string;
}): void {
  try {
    const db = getDb();
    db.insert(apiUsage)
      .values({
        id: newId('usage'),
        providerId: entry.providerId,
        modelIdentifier: entry.modelIdentifier,
        taskType: entry.taskType,
        promptTokens: entry.promptTokens,
        completionTokens: entry.completionTokens,
        totalTokens: entry.totalTokens,
        durationMs: entry.durationMs,
        status: entry.status,
        error: entry.error ?? null,
        createdAt: new Date().toISOString(),
      })
      .run();
  } catch {
    // Non-fatal telemetry write
  }
}

export async function runAiCompletion(req: AiCompletionRequest): Promise<AiCompletionResponse> {
  const started = Date.now();
  const { provider, modelIdentifier } = resolveProviderAndModel(req);
  const protocol = provider.protocol as AiProtocol;
  const apiKey = getProviderApiKey(provider);

  const customHeaders: Record<string, string> = (() => {
    try {
      return JSON.parse(provider.headersJson || '{}') as Record<string, string>;
    } catch {
      return {};
    }
  })();

  const temperature = req.temperature ?? provider.temperature ?? 0.7;
  const maxTokens = req.maxTokens ?? provider.maxTokens ?? 2048;
  const timeoutMs = provider.timeoutMs || 30000;
  const retryCount = provider.retryCount ?? 1;

  try {
    let text = '';
    let promptTokens = 0;
    let completionTokens = 0;

    if (protocol === 'google_gemini') {
      if (!apiKey) {
        throw new Error(
          provider.isSystemEnv
            ? 'Built-in Gemini API key is not available in server environment. Configure GEMINI_API_KEY in Settings > Secrets or add a custom AI provider.'
            : `Provider "${provider.name}" is missing an API key.`,
        );
      }

      if (provider.isSystemEnv || provider.baseUrl.includes('generativelanguage.googleapis.com')) {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });
        const interactionPromise = ai.interactions.create({
          model: modelIdentifier,
          input: req.prompt,
          ...(req.systemInstruction ? { system_instruction: req.systemInstruction } : {}),
          ...(req.expectJson
            ? {
                response_format: {
                  type: 'text',
                  mime_type: 'application/json',
                },
              }
            : {}),
          store: false,
        });
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Gemini request timed out after ${timeoutMs}ms`)),
            Math.max(3000, timeoutMs),
          );
        });
        try {
          const interaction = await Promise.race([interactionPromise, timeoutPromise]);
          text = interaction.output_text ?? '';
        } finally {
          if (timerId) clearTimeout(timerId);
        }
      } else {
        // Custom Gemini-compatible proxy baseUrl
        const cleanBase = provider.baseUrl.replace(/\/+$/, '');
        assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
        const endpoint = `${cleanBase}/v1beta/models/${encodeURIComponent(modelIdentifier)}:generateContent`;
        const res = await fetchWithTimeoutAndRetry(
          endpoint,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
              ...customHeaders,
            },
            body: JSON.stringify({
              ...(req.systemInstruction
                ? { systemInstruction: { parts: [{ text: req.systemInstruction }] } }
                : {}),
              contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
              generationConfig: {
                maxOutputTokens: maxTokens,
                ...(req.expectJson ? { responseMimeType: 'application/json' } : {}),
              },
            }),
          },
          timeoutMs,
          retryCount,
        );
        const data = (await res.json()) as {
          error?: { message?: string };
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        if (!res.ok) {
          throw new Error(data.error?.message || `Gemini proxy error (${res.status})`);
        }
        text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        promptTokens = data.usageMetadata?.promptTokenCount || 0;
        completionTokens = data.usageMetadata?.candidatesTokenCount || 0;
      }
    } else if (protocol === 'openai_chat') {
      const cleanBase = provider.baseUrl.replace(/\/+$/, '');
      assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
      const endpoint = cleanBase.endsWith('/chat/completions')
        ? cleanBase
        : `${cleanBase}/chat/completions`;
      const messages: Array<{ role: string; content: string }> = [];
      if (req.systemInstruction) {
        messages.push({ role: 'system', content: req.systemInstruction });
      }
      messages.push({ role: 'user', content: req.prompt });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...customHeaders,
      };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const body: Record<string, unknown> = {
        model: modelIdentifier,
        messages,
        temperature,
        max_tokens: maxTokens,
        top_p: provider.topP ?? 1.0,
      };
      if (req.expectJson) {
        body.response_format = { type: 'json_object' };
      }

      const res = await fetchWithTimeoutAndRetry(
        endpoint,
        { method: 'POST', headers, body: JSON.stringify(body) },
        timeoutMs,
        retryCount,
      );
      const data = (await res.json()) as {
        error?: { message?: string };
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (!res.ok) {
        throw new Error(data.error?.message || `OpenAI-compatible endpoint returned HTTP ${res.status}`);
      }
      text = data.choices?.[0]?.message?.content || '';
      promptTokens = data.usage?.prompt_tokens || 0;
      completionTokens = data.usage?.completion_tokens || 0;
    } else if (protocol === 'openai_responses') {
      const cleanBase = provider.baseUrl.replace(/\/+$/, '');
      assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
      const endpoint = cleanBase.endsWith('/responses') ? cleanBase : `${cleanBase}/responses`;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...customHeaders,
      };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetchWithTimeoutAndRetry(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: modelIdentifier,
            input: req.prompt,
            ...(req.systemInstruction ? { instructions: req.systemInstruction } : {}),
            max_output_tokens: maxTokens,
            temperature,
          }),
        },
        timeoutMs,
        retryCount,
      );
      const data = (await res.json()) as {
        error?: { message?: string };
        output_text?: string;
        output?: Array<{ content?: Array<{ text?: string }> }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      if (!res.ok) {
        throw new Error(data.error?.message || `Responses API returned HTTP ${res.status}`);
      }
      text =
        data.output_text ||
        data.output?.flatMap((o) => o.content || []).map((c) => c.text || '').join('') ||
        '';
      promptTokens = data.usage?.input_tokens || 0;
      completionTokens = data.usage?.output_tokens || 0;
    } else if (protocol === 'anthropic_messages') {
      const cleanBase = provider.baseUrl.replace(/\/+$/, '');
      assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
      const endpoint = cleanBase.endsWith('/messages') ? cleanBase : `${cleanBase}/messages`;
      if (!apiKey) {
        throw new Error(`Provider "${provider.name}" requires an API key for Anthropic Messages API.`);
      }
      const res = await fetchWithTimeoutAndRetry(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            ...customHeaders,
          },
          body: JSON.stringify({
            model: modelIdentifier,
            max_tokens: maxTokens,
            temperature,
            ...(req.systemInstruction ? { system: req.systemInstruction } : {}),
            messages: [{ role: 'user', content: req.prompt }],
          }),
        },
        timeoutMs,
        retryCount,
      );
      const data = (await res.json()) as {
        error?: { message?: string };
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      if (!res.ok) {
        throw new Error(data.error?.message || `Anthropic Messages API returned HTTP ${res.status}`);
      }
      text = data.content?.filter((c) => c.type === 'text').map((c) => c.text || '').join('') || '';
      promptTokens = data.usage?.input_tokens || 0;
      completionTokens = data.usage?.output_tokens || 0;
    } else if (protocol === 'custom_http') {
      assertSafeOutboundUrl(provider.baseUrl, { allowLocalOllama: true });
      let bodyTemplate: Record<string, unknown> = { prompt: '{{prompt}}', model: '{{model}}' };
      try {
        const parsed = JSON.parse(provider.bodyTemplateJson || '{}') as Record<string, unknown>;
        if (Object.keys(parsed).length > 0) bodyTemplate = parsed;
      } catch {
        // fallback template
      }
      const bodyPayload = interpolateTemplateValue(bodyTemplate, {
        prompt: req.prompt,
        system: req.systemInstruction || '',
        model: modelIdentifier,
        temperature,
        max_tokens: maxTokens,
      });

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...customHeaders,
      };
      if (apiKey && !headers['Authorization'] && !headers['x-api-key']) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }

      const res = await fetchWithTimeoutAndRetry(
        provider.baseUrl,
        { method: 'POST', headers, body: JSON.stringify(bodyPayload) },
        timeoutMs,
        retryCount,
      );
      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`Custom HTTP endpoint returned HTTP ${res.status}: ${rawText.slice(0, 200)}`);
      }
      try {
        const parsed = JSON.parse(rawText);
        text = extractByDotPath(parsed, provider.responsePath || '');
      } catch {
        text = rawText;
      }
    } else {
      throw new Error(`Unsupported AI protocol: ${protocol}`);
    }

    const durationMs = Date.now() - started;
    const totalTokens = promptTokens + completionTokens;
    recordApiUsage({
      providerId: provider.id,
      modelIdentifier,
      taskType: req.taskType || 'general',
      promptTokens,
      completionTokens,
      totalTokens,
      durationMs,
      status: 'success',
    });

    return {
      text,
      providerId: provider.id,
      providerName: provider.name,
      model: modelIdentifier,
      protocol,
      durationMs,
      usage: { promptTokens, completionTokens, totalTokens },
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    recordApiUsage({
      providerId: provider.id,
      modelIdentifier,
      taskType: req.taskType || 'general',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      durationMs,
      status: 'error',
      error: msg,
    });
    throw err;
  }
}

export async function discoverProviderModels(
  providerId: string,
): Promise<{ models: Array<{ id: string; name: string }>; note?: string }> {
  const db = getDb();
  const provider = db.select().from(aiProviders).where(eq(aiProviders.id, providerId)).get();
  if (!provider) throw new Error('Provider not found');

  const apiKey = getProviderApiKey(provider);

  if (provider.protocol === 'google_gemini' && provider.isSystemEnv) {
    return {
      models: [
        { id: 'gemini-helium', name: 'Gemini Helium (Fast Text & JSON)' },
        { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
      ],
      note: 'Curated models compatible with the server-side Gemini Interactions SDK.',
    };
  }

  if (provider.protocol === 'openai_chat' || provider.protocol === 'openai_responses') {
    const cleanBase = provider.baseUrl.replace(/\/+$/, '').replace(/\/(chat\/completions|responses)$/, '');
    assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
    const headers: Record<string, string> = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    const res = await fetchWithTimeoutAndRetry(`${cleanBase}/models`, { headers }, 12000, 0);
    if (!res.ok) {
      throw new Error(`Model discovery failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { data?: Array<{ id: string }>; models?: Array<{ name?: string; id?: string }> };
    const list =
      data.data?.map((m) => ({ id: m.id, name: m.id })) ||
      data.models?.map((m) => ({ id: m.id || m.name || '', name: m.name || m.id || '' })) ||
      [];
    return { models: list.filter((m) => m.id).slice(0, 60) };
  }

  if (provider.protocol === 'anthropic_messages') {
    const cleanBase = provider.baseUrl.replace(/\/+$/, '').replace(/\/messages$/, '');
    assertSafeOutboundUrl(cleanBase, { allowLocalOllama: true });
    if (!apiKey) throw new Error('API key required to list Anthropic models');
    const res = await fetchWithTimeoutAndRetry(
      `${cleanBase}/models`,
      { headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' } },
      12000,
      0,
    );
    if (!res.ok) throw new Error(`Anthropic model discovery returned HTTP ${res.status}`);
    const data = (await res.json()) as { data?: Array<{ id: string; display_name?: string }> };
    return {
      models: (data.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id })),
    };
  }

  return {
    models: [],
    note: 'Automatic model discovery is not supported for this custom protocol; add model identifiers manually.',
  };
}

export function safeParseJsonFromAi<T>(raw: string): T | null {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        // continue
      }
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // continue
      }
    }
    return null;
  }
}
