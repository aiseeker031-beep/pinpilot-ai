'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Plus,
  Trash2,
  Zap,
  RefreshCw,
  Download,
  Save,
  Shield,
  BookOpen,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '@/lib/client/api';

interface ProviderRecord {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  maskedApiKey: string;
  isSystemEnv: boolean;
  temperature: number;
  maxTokens: number;
  topP: number;
  timeoutMs: number;
  retryCount: number;
  streaming: boolean;
  enabled: boolean;
  isDefault: boolean;
  lastTestedAt: string | null;
  lastStatus: string | null;
  models: Array<{ id: string; modelIdentifier: string; displayName: string; isDefault: boolean }>;
}

interface GlobalSettings {
  defaultProviderId?: string;
  defaultModel?: string;
  timezone?: string;
  dailyPinLimit?: number;
  minIntervalMinutes?: number;
  requireApprovalByDefault?: boolean;
  allowAutoRepublish?: boolean;
  defaultTimeoutMs?: number;
  defaultRetries?: number;
  taskModels?: Record<string, { providerId?: string; model?: string }>;
}

const PROTOCOLS = [
  { value: 'openai_chat', label: 'OpenAI-Compatible Chat Completions (OpenAI / OpenRouter / Groq / Ollama)' },
  { value: 'openai_responses', label: 'OpenAI-Compatible Responses API' },
  { value: 'anthropic_messages', label: 'Anthropic-Compatible Messages API' },
  { value: 'google_gemini', label: 'Google Gemini-Compatible API' },
  { value: 'custom_http', label: 'Custom HTTP JSON API' },
];

const TASK_KEYS = [
  { key: 'research', label: 'Niche & Keyword Research' },
  { key: 'article_writing', label: 'Article Writing' },
  { key: 'seo', label: 'Pinterest SEO Metadata' },
  { key: 'image_prompt', label: 'Image Prompt Generation' },
  { key: 'content_rewriting', label: 'Content Rewriting & Optimization' },
];

export default function ProvidersSettingsView() {
  const [subTab, setSubTab] = useState<'providers' | 'automation' | 'security' | 'docs'>('providers');
  const [providers, setProviders] = useState<ProviderRecord[]>([]);
  const [settings, setSettings] = useState<GlobalSettings>({});
  const [envInfo, setEnvInfo] = useState<Record<string, unknown>>({});
  const [auditLogs, setAuditLogs] = useState<Array<{ id: string; action: string; resourceType: string; createdAt: string }>>([]);

  // New provider form
  const [name, setName] = useState('');
  const [protocol, setProtocol] = useState('openai_chat');
  const [baseUrl, setBaseUrl] = useState('https://openrouter.ai/api/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelIdentifier, setModelIdentifier] = useState('meta-llama/llama-3.3-70b-instruct:free');
  const [responsePath, setResponsePath] = useState('');
  const [headersJson, setHeadersJson] = useState('{}');
  const [bodyTemplateJson, setBodyTemplateJson] = useState('{"model":"{{model}}","prompt":"{{prompt}}"}');

  // Manual model add
  const [manualModel, setManualModel] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [pRes, sRes] = await Promise.all([
      apiFetch<{ providers: ProviderRecord[] }>('/api/providers'),
      apiFetch<{ settings: GlobalSettings; environment: Record<string, unknown> }>('/api/settings'),
    ]);
    setProviders(pRes.providers);
    setSettings(sRes.settings);
    setEnvInfo(sRes.environment);

    try {
      const bRes = await apiFetch<{ auditLogs: Array<{ id: string; action: string; resourceType: string; createdAt: string }> }>(
        '/api/admin/backup',
      );
      setAuditLogs(bRes.auditLogs || []);
    } catch {
      // Non-admin role won't view admin backup logs
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => (active ? load() : undefined))
      .catch((e: Error) => {
        if (active) setErrorMsg(e.message);
      });
    return () => {
      active = false;
    };
  }, [load]);

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/providers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          protocol,
          baseUrl,
          apiKey: apiKey || undefined,
          modelIdentifier,
          headersJson,
          bodyTemplateJson,
          responsePath,
        }),
      });
      setName('');
      setApiKey('');
      setStatusMsg('Custom AI provider added and encrypted server-side.');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add provider');
    }
  };

  const handleTestProvider = async (providerId: string, model?: string) => {
    setTestingId(providerId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ response: string; model: string; durationMs: number }>(
        '/api/providers',
        {
          method: 'PATCH',
          body: JSON.stringify({ action: 'test_connection', providerId, model }),
        },
      );
      setStatusMsg(
        `Connection verified (${res.model}, ${res.durationMs}ms): "${res.response.slice(0, 80)}"`,
      );
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Provider test failed');
    } finally {
      setTestingId(null);
    }
  };

  const handleDiscoverModels = async (providerId: string) => {
    setTestingId(providerId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ models: Array<{ id: string }>; added: number; note?: string }>(
        '/api/providers',
        {
          method: 'PATCH',
          body: JSON.stringify({ action: 'discover_models', providerId }),
        },
      );
      setStatusMsg(
        res.note || `Discovered ${res.models.length} models (${res.added} new models added).`,
      );
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Model discovery failed');
    } finally {
      setTestingId(null);
    }
  };

  const handleAddManualModel = async (providerId: string) => {
    const mod = manualModel[providerId]?.trim();
    if (!mod) return;
    setErrorMsg(null);
    try {
      await apiFetch('/api/providers', {
        method: 'PUT',
        body: JSON.stringify({ action: 'add_model', providerId, modelIdentifier: mod }),
      });
      setManualModel((prev) => ({ ...prev, [providerId]: '' }));
      setStatusMsg(`Added model "${mod}" to provider.`);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add model');
    }
  };

  const handleDeleteProvider = async (id: string) => {
    setErrorMsg(null);
    try {
      await apiFetch(`/api/providers?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      setStatusMsg('Provider deleted.');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setStatusMsg('Automation settings and task-specific models saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings');
    }
  };

  const handleDownloadBackup = async () => {
    const token = getAuthToken();
    const res = await fetch('/api/admin/backup?download=1', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setErrorMsg('Backup download failed (Admin role required).');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pinpilot-sqlite-backup-${new Date().toISOString().slice(0, 10)}.db`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('SQLite database backup downloaded.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            AI Providers & Platform Settings
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Configure unlimited custom AI endpoints across 5 API protocols, assign models per
            task, manage global limits, and export database backups.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          {[
            { id: 'providers', label: 'AI Providers' },
            { id: 'automation', label: 'Task Models & Limits' },
            { id: 'security', label: 'Backup & Audit' },
            { id: 'docs', label: 'API Docs' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {statusMsg && (
        <div role="status" className="p-3.5 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {subTab === 'providers' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Add Custom AI Provider Form */}
          <form
            onSubmit={handleAddProvider}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <h2 className="text-base font-semibold text-slate-900">
              Add Custom AI Provider
            </h2>
            <div>
              <label htmlFor="prov-name" className="block text-xs font-medium text-slate-700 mb-1">
                Provider Name
              </label>
              <input
                id="prov-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="OpenRouter Free / Groq / Ollama / Custom"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="prov-proto" className="block text-xs font-medium text-slate-700 mb-1">
                API Protocol Adapter
              </label>
              <select
                id="prov-proto"
                value={protocol}
                onChange={(e) => setProtocol(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {PROTOCOLS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="prov-url" className="block text-xs font-medium text-slate-700 mb-1">
                API Base URL
              </label>
              <input
                id="prov-url"
                type="url"
                required
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.groq.com/openai/v1"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="prov-model" className="block text-xs font-medium text-slate-700 mb-1">
                Default Model Identifier
              </label>
              <input
                id="prov-model"
                required
                value={modelIdentifier}
                onChange={(e) => setModelIdentifier(e.target.value)}
                placeholder="llama-3.3-70b-versatile"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="prov-key" className="block text-xs font-medium text-slate-700 mb-1">
                Custom Provider API Key (encrypted server-side, optional for local Ollama)
              </label>
              <input
                id="prov-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-... / gsk_... / optional"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            {protocol === 'custom_http' && (
              <>
                <div>
                  <label htmlFor="prov-resp-path" className="block text-xs font-medium text-slate-700 mb-1">
                    JSON Response Dot-Path (e.g. data.output.text)
                  </label>
                  <input
                    id="prov-resp-path"
                    value={responsePath}
                    onChange={(e) => setResponsePath(e.target.value)}
                    placeholder="choices.0.text"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="prov-body" className="block text-xs font-medium text-slate-700 mb-1">
                    Custom Body Template JSON
                  </label>
                  <textarea
                    id="prov-body"
                    rows={3}
                    value={bodyTemplateJson}
                    onChange={(e) => setBodyTemplateJson(e.target.value)}
                    className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </>
            )}

            <div>
              <label htmlFor="prov-headers" className="block text-xs font-medium text-slate-700 mb-1">
                Custom Request Headers (JSON)
              </label>
              <input
                id="prov-headers"
                value={headersJson}
                onChange={(e) => setHeadersJson(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Save AI Provider</span>
            </button>
          </form>

          {/* Registered Providers List */}
          <div className="xl:col-span-7 space-y-4">
            {providers.map((p) => (
              <section
                key={p.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-semibold text-slate-900">{p.name}</h3>
                      {p.isDefault && (
                        <span className="text-xs font-medium text-rose-700">· Default</span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 font-mono truncate">
                      {p.protocol} · {p.baseUrl}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Credential: <span className="font-mono text-slate-700">{p.maskedApiKey}</span>
                      {' · '}
                      Status: <span className="font-medium text-slate-700">{p.lastStatus || 'untested'}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => handleTestProvider(p.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <Zap className="w-3.5 h-3.5 text-rose-700" />
                      <span>Test Live</span>
                    </button>
                    <button
                      type="button"
                      disabled={testingId === p.id}
                      onClick={() => handleDiscoverModels(p.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Fetch Models</span>
                    </button>
                    {!p.isSystemEnv && (
                      <button
                        type="button"
                        onClick={() => handleDeleteProvider(p.id)}
                        aria-label={`Delete provider ${p.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Models List + Manual Add */}
                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="text-xs font-medium text-slate-600">
                    Configured Models ({p.models.length})
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-700">
                    {p.models.map((m) => (
                      <span key={m.id}>{m.modelIdentifier}</span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 max-w-md pt-1">
                    <input
                      type="text"
                      value={manualModel[p.id] || ''}
                      onChange={(e) =>
                        setManualModel((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                      placeholder="Add model identifier manually..."
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddManualModel(p.id)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                    >
                      Add Model
                    </button>
                  </div>
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {subTab === 'automation' && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 max-w-4xl"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Task-Specific AI Model Assignment
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Assign independent providers and models for each stage of the Pinterest automation lifecycle.
            </p>
            <div className="mt-4 divide-y divide-slate-100">
              {TASK_KEYS.map((task) => {
                const current = settings.taskModels?.[task.key] || {};
                return (
                  <div
                    key={task.key}
                    className="py-3 grid grid-cols-1 md:grid-cols-3 gap-3 items-center"
                  >
                    <div className="text-sm font-medium text-slate-800">{task.label}</div>
                    <select
                      value={current.providerId || ''}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          taskModels: {
                            ...(prev.taskModels || {}),
                            [task.key]: { ...current, providerId: e.target.value },
                          },
                        }))
                      }
                      aria-label={`Provider for ${task.label}`}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={current.model || ''}
                      onChange={(e) =>
                        setSettings((prev) => ({
                          ...prev,
                          taskModels: {
                            ...(prev.taskModels || {}),
                            [task.key]: { ...current, model: e.target.value },
                          },
                        }))
                      }
                      placeholder="Model identifier"
                      aria-label={`Model for ${task.label}`}
                      className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="set-tz" className="block text-xs font-medium text-slate-700 mb-1">
                Default Publishing Timezone
              </label>
              <input
                id="set-tz"
                value={settings.timezone || 'Asia/Karachi'}
                onChange={(e) => setSettings((s) => ({ ...s, timezone: e.target.value }))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="set-limit" className="block text-xs font-medium text-slate-700 mb-1">
                Daily Pin Publishing Limit
              </label>
              <input
                id="set-limit"
                type="number"
                min={1}
                max={200}
                value={settings.dailyPinLimit ?? 15}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, dailyPinLimit: Number(e.target.value) }))
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="set-interval" className="block text-xs font-medium text-slate-700 mb-1">
                Min Interval Between Repeated Pins (min)
              </label>
              <input
                id="set-interval"
                type="number"
                min={15}
                max={10080}
                value={settings.minIntervalMinutes ?? 180}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, minIntervalMinutes: Number(e.target.value) }))
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-6 pt-2 text-sm">
            <label className="inline-flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settings.requireApprovalByDefault ?? true)}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, requireApprovalByDefault: e.target.checked }))
                }
                className="rounded border-slate-300"
              />
              <span>Require operator approval before publishing</span>
            </label>
            <label className="inline-flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settings.allowAutoRepublish ?? false)}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, allowAutoRepublish: e.target.checked }))
                }
                className="rounded border-slate-300"
              />
              <span>Allow optimization agent to propose auto-republish</span>
            </label>
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            <span>Save Automation Settings</span>
          </button>
        </form>
      )}

      {subTab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-rose-700" />
              <h2 className="text-base font-semibold text-slate-900">
                Security & Database Backup
              </h2>
            </div>
            <dl className="divide-y divide-slate-100 text-xs">
              {Object.entries(envInfo).map(([k, v]) => (
                <div key={k} className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-600 font-mono">{k}</dt>
                  <dd className="font-semibold text-slate-900">{String(v)}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Download SQLite Backup (.db)</span>
            </button>
          </section>

          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">
              Recent Security & System Audit Trail
            </h2>
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 px-3">Resource</th>
                    <th className="py-2 pl-3 text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {auditLogs.slice(0, 15).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-3 text-slate-900">{log.action}</td>
                      <td className="py-2 px-3 text-slate-600">{log.resourceType}</td>
                      <td className="py-2 pl-3 text-right text-slate-500 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'docs' && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-4xl">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-rose-700" />
            <h2 className="text-base font-semibold text-slate-900">
              PinPilot AI REST API & External Cron Documentation
            </h2>
          </div>
          <p className="text-sm text-slate-600">
            All protected endpoints require an <code className="font-mono text-xs">Authorization: Bearer &lt;token&gt;</code> header obtained via <code className="font-mono text-xs">POST /api/auth</code>. The scheduler tick endpoint additionally accepts <code className="font-mono text-xs">X-Cron-Secret</code> for headless scheduled publishing via GitHub Actions, Vercel Cron, or Cloudflare Cron Triggers.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-t border-slate-200">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4">Endpoint</th>
                  <th className="py-2 px-3">Methods</th>
                  <th className="py-2 pl-3">Capability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[
                  ['/api/auth', 'GET, POST', 'First-run admin setup, sign-in, team account creation, logout'],
                  ['/api/providers', 'GET, POST, PUT, PATCH, DELETE', '5-protocol AI provider CRUD, model discovery, live test'],
                  ['/api/mcp', 'GET, POST, PATCH, DELETE', 'MCP server registration, Streamable HTTP/SSE tool discovery & sandboxed call'],
                  ['/api/skills', 'GET, POST, PATCH, DELETE', 'SKILL.md/MD/JSON/ZIP upload, dependency validation & skill chain runner'],
                  ['/api/prompts', 'GET, POST, PUT, PATCH, DELETE', 'Versioned prompt library, {{variable}} composer & multi-prompt test'],
                  ['/api/websites', 'GET, POST, PATCH, DELETE', 'WordPress REST API connection test, post/RSS/sitemap discovery'],
                  ['/api/pinterest & /auth/callback', 'GET, POST, PATCH, DELETE', 'Pinterest OAuth 2.0, boards CRUD, official v5 pin publishing & analytics'],
                  ['/api/research, /content-plans, /articles, /pins', 'Full CRUD', 'End-to-end research, calendar, SEO article writing & 1000x1500 pin rendering'],
                  ['/api/workflows', 'GET, POST, PUT, PATCH, DELETE', 'DAG workflow editor, live runner & human approval pause/resume'],
                  ['/api/agents', 'GET, PUT, POST', '10 specialized AI agents configuration & multi-agent delegation'],
                  ['/api/scheduler & /api/scheduler/tick', 'GET, POST, PATCH, DELETE', 'Persistent publishing queue & headless external cron tick'],
                ].map(([ep, methods, desc]) => (
                  <tr key={ep}>
                    <td className="py-2.5 pr-4 font-mono text-slate-900">{ep}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">{methods}</td>
                    <td className="py-2.5 pl-3 text-slate-700">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
