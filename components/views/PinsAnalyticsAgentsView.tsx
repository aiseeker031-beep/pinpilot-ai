'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Image as ImageIcon,
  Download,
  Plus,
  Bot,
  Play,
  Save,
  BarChart3,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

/* ============================================================================
   1. PIN DESIGN & ASSET STUDIO (1000x1500 Templates + Real Local SVG Renderer)
   ============================================================================ */
interface PinDesignRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  backgroundColor: string;
  accentColor: string;
  textColor: string;
  layoutType: string;
  ctaText: string;
}

interface PinAssetRecord {
  id: string;
  filename: string;
  url: string;
  width: number;
  height: number;
  sourceType: string;
  promptUsed: string;
  createdAt: string;
}

export function PinStudioView() {
  const [designs, setDesigns] = useState<PinDesignRecord[]>([]);
  const [assets, setAssets] = useState<PinAssetRecord[]>([]);
  const [headline, setHeadline] = useState('Minimalist Coffee Bar Ideas for Small Kitchens');
  const [supportingText, setSupportingText] = useState(
    '5 clean countertop layouts and ceramic storage essentials.',
  );
  const [destinationUrl, setDestinationUrl] = useState('https://example.com/coffee-bar-ideas');
  const [designId, setDesignId] = useState('');
  const [variations, setVariations] = useState(3);

  // Template creator
  const [tplName, setTplName] = useState('');
  const [tplLayout, setTplLayout] = useState('editorial_split');
  const [tplBg, setTplBg] = useState('#FFFFFF');
  const [tplAccent, setTplAccent] = useState('#C81E3A');
  const [tplText, setTplText] = useState('#0F172A');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{
      designs: PinDesignRecord[];
      assets: PinAssetRecord[];
    }>('/api/pins');
    setDesigns(res.designs);
    setAssets(res.assets);
    if (res.designs[0]) {
      setDesignId((prev) => prev || res.designs[0].id);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => (active ? load() : undefined))
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [load]);

  const handleGeneratePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ created: Array<{ title: string }> }>('/api/pins', {
        method: 'POST',
        body: JSON.stringify({
          action: 'generate_pin',
          headline,
          supportingText,
          destinationUrl,
          designId,
          variations,
        }),
      });
      setNotice(
        `Rendered ${res.created.length} high-resolution 1000×1500 pin graphic(s) and created draft pin records.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pin generation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplName.trim()) return;
    setError(null);
    try {
      await apiFetch('/api/pins', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_template',
          name: tplName,
          layoutType: tplLayout,
          backgroundColor: tplBg,
          accentColor: tplAccent,
          textColor: tplText,
          width: 1000,
          height: 1500,
        }),
      });
      setTplName('');
      setNotice('Custom 1000×1500 pin design template saved.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Template creation failed');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Pin Design Studio & Asset Library
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Generate crisp 1000×1500 Pinterest graphics using provider-independent local SVG
          templates with multi-variation testing, preview, and instant download.
        </p>
      </div>

      {notice && (
        <div role="status" className="p-3.5 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-5 space-y-5">
          <form
            onSubmit={handleGeneratePin}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
          >
            <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <ImageIcon className="w-4 h-4 text-rose-700" />
              <span>Render Pinterest Pin Variations</span>
            </div>
            <div>
              <label htmlFor="pin-hl" className="block text-xs font-medium text-slate-700 mb-1">
                Pin Headline
              </label>
              <input
                id="pin-hl"
                required
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pin-sub" className="block text-xs font-medium text-slate-700 mb-1">
                Supporting Copy
              </label>
              <input
                id="pin-sub"
                value={supportingText}
                onChange={(e) => setSupportingText(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pin-url" className="block text-xs font-medium text-slate-700 mb-1">
                Destination URL
              </label>
              <input
                id="pin-url"
                type="url"
                required
                value={destinationUrl}
                onChange={(e) => setDestinationUrl(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pin-tpl" className="block text-xs font-medium text-slate-700 mb-1">
                  Primary Template
                </label>
                <select
                  id="pin-tpl"
                  value={designId}
                  onChange={(e) => setDesignId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {designs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pin-vars" className="block text-xs font-medium text-slate-700 mb-1">
                  Variations (1–3)
                </label>
                <select
                  id="pin-vars"
                  value={variations}
                  onChange={(e) => setVariations(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value={1}>1 Variation</option>
                  <option value={2}>2 Variations</option>
                  <option value={3}>3 Variations</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
            >
              {busy ? 'Rendering...' : 'Generate Pin Graphics'}
            </button>
          </form>

          <form
            onSubmit={handleCreateTemplate}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Create Custom Pin Template (1000×1500)
            </h2>
            <input
              required
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="Template name (e.g. Brand Slate Card)"
              aria-label="Template name"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-4 gap-2 items-center text-xs">
              <select
                value={tplLayout}
                onChange={(e) => setTplLayout(e.target.value)}
                aria-label="Layout type"
                className="col-span-2 px-2 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="editorial_split">Editorial Split</option>
                <option value="full_bleed_band">Full-Bleed Band</option>
                <option value="minimal_frame">Minimal Frame</option>
              </select>
              <label className="flex items-center gap-1">
                <span>BG</span>
                <input type="color" value={tplBg} onChange={(e) => setTplBg(e.target.value)} />
              </label>
              <label className="flex items-center gap-1">
                <span>Accent</span>
                <input
                  type="color"
                  value={tplAccent}
                  onChange={(e) => setTplAccent(e.target.value)}
                />
              </label>
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-slate-900 border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Template</span>
            </button>
          </form>
        </div>

        {/* Rendered Pin Gallery */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">
              Rendered Pin Assets ({assets.length})
            </h2>
            <span className="text-xs font-mono text-slate-500">2:3 Pinterest Ratio</span>
          </div>

          {assets.length === 0 ? (
            <p className="py-10 text-sm text-slate-500">
              No pin graphics rendered yet. Submit the generator form on the left to create
              1000×1500 Pinterest visual assets immediately.
            </p>
          ) : (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {assets.slice(0, 9).map((a) => (
                <div key={a.id} className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <div className="aspect-[2/3] w-full bg-white flex items-center justify-center overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={a.url}
                      alt={a.promptUsed || 'Rendered Pinterest Pin'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="p-2.5 flex items-center justify-between gap-2 text-xs bg-white border-t border-slate-200">
                    <span className="font-mono text-slate-500 tabular-nums">
                      {a.width}×{a.height}
                    </span>
                    <a
                      href={a.url}
                      download={a.filename}
                      className="inline-flex items-center gap-1 font-medium text-rose-700 hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* ============================================================================
   2. 10 SPECIALIZED AI AGENTS & ORCHESTRATOR
   ============================================================================ */
interface AgentRecord {
  id: string;
  slug: string;
  name: string;
  role: string;
  providerId: string | null;
  modelIdentifier: string | null;
  systemPrompt: string;
  temperature: number;
  maxTokens: number;
  enabled: boolean;
  permissions: Record<string, boolean>;
}

export function AgentsView() {
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [providers, setProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedId, setSelectedId] = useState('');
  const [taskInput, setTaskInput] = useState(
    'Suggest 5 high-intent Pinterest keywords for minimalist stoneware mugs.',
  );
  const [delegateSlug, setDelegateSlug] = useState('');
  const [runOutput, setRunOutput] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [aRes, pRes] = await Promise.all([
      apiFetch<{ agents: AgentRecord[] }>('/api/agents'),
      apiFetch<{ providers: Array<{ id: string; name: string }> }>('/api/providers'),
    ]);
    setAgents(aRes.agents);
    setProviders(pRes.providers);
    if (aRes.agents[0]) {
      setSelectedId((prev) => prev || aRes.agents[0].id);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => (active ? load() : undefined))
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [load]);

  const active = agents.find((a) => a.id === selectedId) || agents[0];

  const handleSaveAgent = async () => {
    if (!active) return;
    setError(null);
    try {
      await apiFetch('/api/agents', {
        method: 'PUT',
        body: JSON.stringify({
          id: active.id,
          providerId: active.providerId,
          modelIdentifier: active.modelIdentifier,
          systemPrompt: active.systemPrompt,
          temperature: active.temperature,
          maxTokens: active.maxTokens,
          enabled: active.enabled,
        }),
      });
      setNotice(`Saved configuration for ${active.name}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleRunAgent = async () => {
    if (!active) return;
    setBusy(true);
    setError(null);
    setRunOutput(null);
    try {
      const res = await apiFetch<{
        result: {
          output: string;
          modelUsed: string;
          durationMs: number;
          delegatedResult?: { agentName: string; output: string };
        };
      }>('/api/agents', {
        method: 'POST',
        body: JSON.stringify({
          agentSlug: active.slug,
          task: taskInput,
          delegateToSlug: delegateSlug || undefined,
        }),
      });
      let text = `[${active.name} · ${res.result.modelUsed} · ${res.result.durationMs}ms]\n${res.result.output}`;
      if (res.result.delegatedResult) {
        text += `\n\n--- Delegated to ${res.result.delegatedResult.agentName} ---\n${res.result.delegatedResult.output}`;
      }
      setRunOutput(text);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent execution failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Specialized AI Agents ({agents.length})
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Assign distinct AI providers, models, system prompts, and permissions to each
          specialist agent and test controlled multi-agent task delegation.
        </p>
      </div>

      {notice && (
        <div role="status" className="p-3.5 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {agents.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelectedId(a.id)}
              className={`w-full text-left p-4 transition-colors ${
                a.id === active?.id ? 'bg-slate-900 text-white' : 'hover:bg-slate-50 text-slate-900'
              }`}
            >
              <div className="flex items-center justify-between text-sm font-semibold">
                <span className="inline-flex items-center gap-2">
                  <Bot className="w-4 h-4 shrink-0" />
                  <span>{a.name}</span>
                </span>
                <span
                  className={`text-[11px] font-mono ${
                    a.id === active?.id ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {a.modelIdentifier || 'default'}
                </span>
              </div>
              <p
                className={`text-xs mt-1 line-clamp-2 ${
                  a.id === active?.id ? 'text-slate-300' : 'text-slate-600'
                }`}
              >
                {a.role}
              </p>
            </button>
          ))}
        </aside>

        {active && (
          <div className="xl:col-span-8 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">{active.name}</h2>
                  <p className="text-xs text-slate-500">{active.role}</p>
                </div>
                <button
                  type="button"
                  onClick={handleSaveAgent}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Agent</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ag-prov" className="block text-xs font-medium text-slate-700 mb-1">
                    Assigned AI Provider
                  </label>
                  <select
                    id="ag-prov"
                    value={active.providerId || ''}
                    onChange={(e) =>
                      setAgents((prev) =>
                        prev.map((x) =>
                          x.id === active.id ? { ...x, providerId: e.target.value } : x,
                        ),
                      )
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ag-mod" className="block text-xs font-medium text-slate-700 mb-1">
                    Model Identifier
                  </label>
                  <input
                    id="ag-mod"
                    value={active.modelIdentifier || ''}
                    onChange={(e) =>
                      setAgents((prev) =>
                        prev.map((x) =>
                          x.id === active.id ? { ...x, modelIdentifier: e.target.value } : x,
                        ),
                      )
                    }
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ag-sys" className="block text-xs font-medium text-slate-700 mb-1">
                  System Prompt
                </label>
                <textarea
                  id="ag-sys"
                  rows={3}
                  value={active.systemPrompt}
                  onChange={(e) =>
                    setAgents((prev) =>
                      prev.map((x) =>
                        x.id === active.id ? { ...x, systemPrompt: e.target.value } : x,
                      ),
                    )
                  }
                  className="w-full p-2.5 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
              <h3 className="text-sm font-semibold text-slate-900">
                Execute Agent & Optional Delegation
              </h3>
              <textarea
                rows={3}
                value={taskInput}
                onChange={(e) => setTaskInput(e.target.value)}
                aria-label="Agent task prompt"
                className="w-full p-2.5 text-xs border border-slate-300 rounded-lg"
              />
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={delegateSlug}
                  onChange={(e) => setDelegateSlug(e.target.value)}
                  aria-label="Delegate follow-up agent"
                  className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">No delegation (single agent)</option>
                  {agents
                    .filter((a) => a.slug !== active.slug)
                    .map((a) => (
                      <option key={a.id} value={a.slug}>
                        Delegate output to {a.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRunAgent}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{busy ? 'Executing...' : `Run ${active.name}`}</span>
                </button>
              </div>
              {runOutput && (
                <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs whitespace-pre-wrap max-h-72 overflow-y-auto">
                  {runOutput}
                </pre>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
   3. REAL ANALYTICS & AI OPTIMIZATION
   ============================================================================ */
export function AnalyticsView() {
  const [summary, setSummary] = useState<{
    publishedPins: number;
    scheduledPins: number;
    failedPins: number;
    draftPins: number;
    impressions: number;
    saves: number;
    outboundClicks: number;
    engagementRate: number;
    hasLivePinterestMetrics: boolean;
    aiCallsRecorded: number;
  } | null>(null);
  const [reportText, setReportText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ summary: NonNullable<typeof summary> }>('/api/analytics')
      .then((res) => setSummary(res.summary))
      .catch((e) => setError(e.message));
  }, []);

  const handleRunOptimization = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ report: { output: string; modelUsed: string } }>(
        '/api/analytics',
        { method: 'POST' },
      );
      setReportText(res.report.output);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Optimization report failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Analytics & AI Optimization
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Displays strictly real database records and official Pinterest v5 analytics. Never
            fabricates impressions, clicks, or saves.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleRunOptimization}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg self-start whitespace-nowrap"
        >
          <Sparkles className="w-4 h-4" />
          <span>{busy ? 'Analyzing...' : 'Run Optimization Agent'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {summary && (
        <>
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              {[
                { label: 'Published Pins', value: summary.publishedPins },
                { label: 'Scheduled Pins', value: summary.scheduledPins },
                { label: 'Draft / Approved Pins', value: summary.draftPins },
                { label: 'Failed Pins / Jobs', value: summary.failedPins },
              ].map((m) => (
                <div key={m.label} className="p-5">
                  <div className="text-xs font-medium text-slate-500">{m.label}</div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              {[
                { label: 'Live Impressions', value: summary.impressions },
                { label: 'Live Saves', value: summary.saves },
                { label: 'Live Outbound Clicks', value: summary.outboundClicks },
                { label: 'Engagement Rate', value: `${summary.engagementRate}%` },
              ].map((m) => (
                <div key={m.label} className="p-5">
                  <div className="text-xs font-medium text-slate-500">{m.label}</div>
                  <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {!summary.hasLivePinterestMetrics && (
            <div className="p-4 bg-white border border-slate-200 rounded-xl flex items-start gap-3 text-xs text-slate-600">
              <BarChart3 className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <p>
                No Pinterest API v5 daily metrics have been synced yet. Connect a Pinterest
                Business account in Websites &amp; Pinterest and sync analytics to populate live
                impressions, saves, and outbound click charts.
              </p>
            </div>
          )}
        </>
      )}

      {reportText && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="text-sm font-semibold text-slate-900">
            Optimization Agent Recommendations (Advisory Only — Auto-Republish Disabled)
          </div>
          <pre className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs whitespace-pre-wrap leading-relaxed">
            {reportText}
          </pre>
        </section>
      )}
    </div>
  );
}
