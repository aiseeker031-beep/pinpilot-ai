'use client';

import { useEffect, useState, useCallback } from 'react';
import { Upload, Plus, Play, Copy, Trash2, Layers } from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface SkillRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  instructions: string;
  format: string;
  version: string;
  enabled: boolean;
  dependencies: string[];
}

interface PromptRecord {
  id: string;
  name: string;
  category: string;
  description: string;
  systemInstruction: string;
  template: string;
  variables: string[];
  version: number;
  taskType: string;
}

export default function SkillsPromptsView() {
  const [tab, setTab] = useState<'skills' | 'prompts'>('skills');
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [prompts, setPrompts] = useState<PromptRecord[]>([]);

  // Skill form
  const [skillName, setSkillName] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillInstr, setSkillInstr] = useState('');
  const [skillDeps, setSkillDeps] = useState('');
  const [chainSlug, setChainSlug] = useState('pin-creation');
  const [chainInput, setChainInput] = useState(
    'Niche: minimalist kitchen storage ideas for small apartments',
  );
  const [chainResult, setChainResult] = useState<string | null>(null);

  // Prompt form & composer
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState('seo');
  const [pSystem, setPSystem] = useState('');
  const [pTemplate, setPTemplate] = useState(
    'Create a Pinterest title and description for {{product_name}} targeting {{target_keyword}} on {{website_url}}.',
  );
  const [selectedPromptIds, setSelectedPromptIds] = useState<string[]>([]);
  const [varValues, setVarValues] = useState<Record<string, string>>({
    website_url: 'https://example.com',
    product_name: 'Handcrafted Linen Apron',
    target_keyword: 'minimalist kitchen linen apron',
    target_audience: 'Home bakers and minimalist cooks',
    brand_voice: 'Warm, crisp, practical',
    destination_url: 'https://example.com/linen-apron',
    pin_description: 'Durable washed linen apron for daily baking.',
  });
  const [composedPreview, setComposedPreview] = useState<string | null>(null);
  const [aiOutput, setAiOutput] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [sRes, pRes] = await Promise.all([
      apiFetch<{ skills: SkillRecord[] }>('/api/skills'),
      apiFetch<{ prompts: PromptRecord[] }>('/api/prompts'),
    ]);
    setSkills(sRes.skills);
    setPrompts(pRes.prompts);
    if (pRes.prompts.length > 0) {
      setSelectedPromptIds((prev) => (prev.length > 0 ? prev : [pRes.prompts[0].id]));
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

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/skills', {
        method: 'POST',
        body: JSON.stringify({
          name: skillName,
          description: skillDesc,
          instructions: skillInstr,
          dependencies: skillDeps
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setSkillName('');
      setSkillDesc('');
      setSkillInstr('');
      setSkillDeps('');
      setNotice('Custom skill registered and validated against circular loops.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create skill');
    }
  };

  const handleUploadSkillFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiFetch<{ slug: string }>('/api/skills', {
        method: 'POST',
        body: fd,
      });
      setNotice(`Uploaded skill package "${res.slug}" successfully.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Skill file upload failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleRunSkillChain = async () => {
    setBusy(true);
    setError(null);
    setChainResult(null);
    try {
      const res = await apiFetch<{
        chainOrder: string[];
        outputs: Array<{ slug: string; name: string; output: string }>;
      }>('/api/skills', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'run_chain', slug: chainSlug, input: chainInput }),
      });
      setChainResult(
        `Executed chain: ${res.chainOrder.join(' → ')}\n\n` +
          res.outputs.map((o) => `=== ${o.name} ===\n${o.output}`).join('\n\n'),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Skill chain execution failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ id: string }>('/api/prompts', {
        method: 'POST',
        body: JSON.stringify({
          name: pName,
          category: pCategory,
          systemInstruction: pSystem,
          template: pTemplate,
        }),
      });
      setPName('');
      setSelectedPromptIds([res.id]);
      setNotice('Prompt created and version 1 stored.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save prompt');
    }
  };

  const handleDuplicatePrompt = async (sourceId: string) => {
    await apiFetch('/api/prompts', {
      method: 'POST',
      body: JSON.stringify({ action: 'duplicate', sourceId }),
    });
    setNotice('Prompt duplicated.');
    await load();
  };

  const handleDeletePrompt = async (id: string) => {
    await apiFetch(`/api/prompts?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    setSelectedPromptIds((prev) => prev.filter((x) => x !== id));
    await load();
  };

  const handleComposeOrRunPrompt = async (action: 'preview' | 'execute') => {
    if (selectedPromptIds.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{
        combinedPrompt?: string;
        renderedPrompt?: string;
        output?: string;
        model?: string;
      }>('/api/prompts', {
        method: 'PATCH',
        body: JSON.stringify({
          action,
          promptIds: selectedPromptIds,
          variables: varValues,
        }),
      });
      setComposedPreview(res.combinedPrompt || res.renderedPrompt || '');
      if (action === 'execute') {
        setAiOutput(res.output || '');
        setNotice(`Executed prompt pipeline with ${res.model || 'active model'}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prompt execution failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Skills Registry & Prompt Library
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Upload SKILL.md, Markdown, JSON, or ZIP skill packages with dependency loop
            protection, and compose reusable multi-prompt pipelines with variables.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('skills')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === 'skills' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Skills Manager ({skills.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('prompts')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === 'prompts' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Prompt Library ({prompts.length})
          </button>
        </div>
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

      {tab === 'skills' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-5 space-y-5">
            {/* Upload Skill Package */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Upload className="w-4 h-4 text-rose-700" />
                <span>Upload Skill File (SKILL.md, .md, .json, .zip)</span>
              </div>
              <p className="text-xs text-slate-500">
                ZIP archives are scanned for path traversal and parsed for SKILL.md or skill.json.
              </p>
              <input
                type="file"
                accept=".md,.json,.zip,.txt"
                onChange={handleUploadSkillFile}
                aria-label="Upload skill package"
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-slate-50 hover:file:bg-slate-100"
              />
            </section>

            {/* Create Custom Skill */}
            <form
              onSubmit={handleCreateSkill}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Create Custom Skill
              </h2>
              <div>
                <label htmlFor="sk-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Skill Name
                </label>
                <input
                  id="sk-name"
                  required
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="Seasonal Pin Hook Generator"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="sk-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  id="sk-desc"
                  value={skillDesc}
                  onChange={(e) => setSkillDesc(e.target.value)}
                  placeholder="Creates seasonal hooks based on keyword clusters"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="sk-deps" className="block text-xs font-medium text-slate-700 mb-1">
                  Dependencies (comma-separated slugs, optional)
                </label>
                <input
                  id="sk-deps"
                  value={skillDeps}
                  onChange={(e) => setSkillDeps(e.target.value)}
                  placeholder="pinterest-research, keyword-research"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="sk-instr" className="block text-xs font-medium text-slate-700 mb-1">
                  Instructions
                </label>
                <textarea
                  id="sk-instr"
                  required
                  rows={4}
                  value={skillInstr}
                  onChange={(e) => setSkillInstr(e.target.value)}
                  placeholder="Write exact instructions executed by agents and workflows..."
                  className="w-full p-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
              >
                <Plus className="w-4 h-4" />
                <span>Register Skill</span>
              </button>
            </form>
          </div>

          <div className="xl:col-span-7 space-y-5">
            {/* Skill Chain Runner */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Layers className="w-4 h-4 text-rose-700" />
                <span>Execute Skill Dependency Chain</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={chainSlug}
                  onChange={(e) => setChainSlug(e.target.value)}
                  aria-label="Target skill for chain execution"
                  className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                >
                  {skills.map((s) => (
                    <option key={s.id} value={s.slug}>
                      {s.name} ({s.slug})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={chainInput}
                  onChange={(e) => setChainInput(e.target.value)}
                  className="sm:col-span-2 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleRunSkillChain}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{busy ? 'Executing Chain...' : 'Run Topological Skill Chain'}</span>
              </button>
              {chainResult && (
                <pre className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono whitespace-pre-wrap max-h-64 overflow-y-auto">
                  {chainResult}
                </pre>
              )}
            </section>

            {/* Registered Skills List */}
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">
                Registered Skills
              </h2>
              <ul className="divide-y divide-slate-100">
                {skills.map((s) => (
                  <li key={s.id} className="py-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-slate-900">{s.name}</div>
                      <span className="text-xs font-mono text-slate-500">
                        {s.slug} · v{s.version} · {s.format}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{s.description}</p>
                    {s.dependencies.length > 0 && (
                      <div className="text-xs font-mono text-slate-500">
                        Depends on: {s.dependencies.join(' → ')}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Create Prompt */}
          <form
            onSubmit={handleCreatePrompt}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-slate-900">Create New Prompt</h2>
            <div>
              <label htmlFor="pr-name" className="block text-xs font-medium text-slate-700 mb-1">
                Prompt Name
              </label>
              <input
                id="pr-name"
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="Product Launch Pinterest Hook"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pr-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="pr-cat"
                value={pCategory}
                onChange={(e) => setPCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="seo">SEO Metadata</option>
                <option value="writing">Article Writing</option>
                <option value="research">Niche Research</option>
                <option value="optimization">Optimization</option>
                <option value="image">Image Prompts</option>
              </select>
            </div>
            <div>
              <label htmlFor="pr-sys" className="block text-xs font-medium text-slate-700 mb-1">
                System Instruction
              </label>
              <input
                id="pr-sys"
                value={pSystem}
                onChange={(e) => setPSystem(e.target.value)}
                placeholder="You are a concise Pinterest copywriter."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pr-tpl" className="block text-xs font-medium text-slate-700 mb-1">
                Template (supports {'{{website_url}}'}, {'{{product_name}}'}, {'{{target_keyword}}'}, etc.)
              </label>
              <textarea
                id="pr-tpl"
                required
                rows={4}
                value={pTemplate}
                onChange={(e) => setPTemplate(e.target.value)}
                className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Save Prompt</span>
            </button>
          </form>

          {/* Prompt Pipeline Composer & List */}
          <div className="xl:col-span-7 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                Dynamic Prompt Composer & Multi-Prompt Chaining
              </h2>
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-600">
                  Select 1 or more prompts to compose into a single execution pipeline:
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {prompts.map((p) => {
                    const checked = selectedPromptIds.includes(p.id);
                    return (
                      <div
                        key={p.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPromptIds((prev) => [...prev, p.id]);
                              } else {
                                setSelectedPromptIds((prev) => prev.filter((x) => x !== p.id));
                              }
                            }}
                            className="mt-0.5 rounded border-slate-300"
                          />
                          <div>
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="text-slate-500 font-mono">
                              {p.category} · v{p.version} · vars: {p.variables.join(', ') || 'none'}
                            </div>
                          </div>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDuplicatePrompt(p.id)}
                            aria-label={`Duplicate prompt ${p.name}`}
                            className="p-1.5 text-slate-500 hover:text-slate-900"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePrompt(p.id)}
                            aria-label={`Delete prompt ${p.name}`}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Variable Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['product_name', 'target_keyword', 'website_url', 'target_audience'].map(
                  (key) => (
                    <div key={key}>
                      <label
                        htmlFor={`var-${key}`}
                        className="block text-[11px] font-mono text-slate-600 mb-1"
                      >
                        {`{{${key}}}`}
                      </label>
                      <input
                        id={`var-${key}`}
                        value={varValues[key] || ''}
                        onChange={(e) =>
                          setVarValues((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                    </div>
                  ),
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || selectedPromptIds.length === 0}
                  onClick={() => handleComposeOrRunPrompt('preview')}
                  className="px-3.5 py-2 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                >
                  Compose Preview
                </button>
                <button
                  type="button"
                  disabled={busy || selectedPromptIds.length === 0}
                  onClick={() => handleComposeOrRunPrompt('execute')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{busy ? 'Running...' : 'Test Pipeline Against AI'}</span>
                </button>
              </div>

              {composedPreview && (
                <div>
                  <div className="text-xs font-semibold text-slate-700 mb-1">
                    Rendered Composed Prompt
                  </div>
                  <pre className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono whitespace-pre-wrap">
                    {composedPreview}
                  </pre>
                </div>
              )}

              {aiOutput && (
                <div>
                  <div className="text-xs font-semibold text-emerald-800 mb-1">
                    Live AI Output
                  </div>
                  <pre className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-lg text-xs whitespace-pre-wrap">
                    {aiOutput}
                  </pre>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
