'use client';

import { useEffect, useState, useCallback } from 'react';
import Markdown from 'react-markdown';
import {
  Search,
  Calendar,
  FileText,
  Sparkles,
  CheckCircle2,
  Send,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface ResearchRecord {
  id: string;
  niche: string;
  country: string;
  dataSource: string;
  summary: string;
  topics: string[];
  contentGaps: string[];
  seasonalOpportunities: string[];
  pinterestTopics: string[];
  keywords: Array<{
    id: string;
    keyword: string;
    searchIntent: string;
    isLongTail: boolean;
    dataSource: string;
    opportunityScore: number;
  }>;
  createdAt: string;
}

interface ContentPlanRecord {
  id: string;
  topic: string;
  primaryKeyword: string;
  suggestedTitle: string;
  contentFormat: string;
  suggestedBoard: string;
  targetPublishDate: string;
  priority: string;
  status: string;
  outline: string[];
}

interface ArticleRecord {
  id: string;
  title: string;
  seoTitle: string;
  metaDescription: string;
  excerpt: string;
  contentMarkdown: string;
  duplicateWarning: string | null;
  status: string;
  wpPostUrl: string | null;
  modelUsed: string | null;
  faqs: Array<{ question: string; answer: string }>;
  updatedAt: string;
}

export default function ContentStudioView() {
  const [subTab, setSubTab] = useState<'research' | 'planner' | 'articles'>('research');
  const [researchList, setResearchList] = useState<ResearchRecord[]>([]);
  const [plans, setPlans] = useState<ContentPlanRecord[]>([]);
  const [articles, setArticles] = useState<ArticleRecord[]>([]);
  const [activeArticleId, setActiveArticleId] = useState<string>('');

  // Research inputs
  const [rNiche, setRNiche] = useState('');
  const [rAudience, setRAudience] = useState('');
  const [rCountry, setRCountry] = useState('United States');
  const [rKeywords, setRKeywords] = useState('');

  // Planner inputs
  const [pTopic, setPTopic] = useState('');
  const [pKeyword, setPKeyword] = useState('');
  const [pBoard, setPBoard] = useState('');
  const [pCount, setPCount] = useState(4);

  // Article inputs
  const [aTopic, setATopic] = useState('');
  const [aKeywords, setAKeywords] = useState('');
  const [aVoice, setAVoice] = useState('Practical, editorial, concise');

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [rRes, pRes, aRes] = await Promise.all([
      apiFetch<{ research: ResearchRecord[] }>('/api/research'),
      apiFetch<{ plans: ContentPlanRecord[] }>('/api/content-plans'),
      apiFetch<{ articles: ArticleRecord[] }>('/api/articles'),
    ]);
    setResearchList(rRes.research);
    setPlans(pRes.plans);
    setArticles(aRes.articles);
    if (aRes.articles[0]) {
      setActiveArticleId((prev) => prev || aRes.articles[0].id);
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

  const handleRunResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/research', {
        method: 'POST',
        body: JSON.stringify({
          niche: rNiche,
          targetAudience: rAudience,
          country: rCountry,
          seedKeywords: rKeywords
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        }),
      });
      setRNiche('');
      setNotice('Niche & keyword research saved (labeled transparently as AI estimates).');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Research failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async (mode: 'manual' | 'ai_generate') => {
    if (!pTopic.trim()) {
      setError('Enter a niche or topic first.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/content-plans', {
        method: 'POST',
        body: JSON.stringify(
          mode === 'ai_generate'
            ? { mode: 'ai_generate', niche: pTopic, keywords: pKeyword, count: pCount }
            : {
                topic: pTopic,
                primaryKeyword: pKeyword || pTopic,
                suggestedTitle: pTopic,
                suggestedBoard: pBoard,
              },
        ),
      });
      setPTopic('');
      setPKeyword('');
      setNotice(
        mode === 'ai_generate'
          ? 'Generated AI content calendar entries.'
          : 'Added manual content plan item.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Content planning failed');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateArticle = async (e?: React.FormEvent, fromPlan?: ContentPlanRecord) => {
    if (e) e.preventDefault();
    const topic = fromPlan ? fromPlan.suggestedTitle : aTopic;
    if (!topic.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ id: string; duplicateWarning?: string }>('/api/articles', {
        method: 'POST',
        body: JSON.stringify({
          contentPlanId: fromPlan?.id,
          topic,
          keywords: fromPlan ? fromPlan.primaryKeyword : aKeywords,
          brandVoice: aVoice,
        }),
      });
      setATopic('');
      setActiveArticleId(res.id);
      setSubTab('articles');
      setNotice(
        res.duplicateWarning
          ? `Article generated with warning: ${res.duplicateWarning}`
          : 'SEO article generated and stored with metadata, FAQs, and image prompt.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Article generation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleTransformArticle = async (
    id: string,
    mode: 'rewrite' | 'expand' | 'summarize' | 'seo_optimize' | 'grammar',
  ) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/articles', {
        method: 'PATCH',
        body: JSON.stringify({ id, action: 'transform', mode }),
      });
      setNotice(`Applied "${mode}" pipeline to article.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transform failed');
    } finally {
      setBusy(false);
    }
  };

  const activeArticle = articles.find((a) => a.id === activeArticleId) || articles[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Research, Content Planner & Article Studio
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Discover Pinterest topics and long-tail keywords, build editorial calendars, and
            draft duplicate-checked SEO articles ready for WordPress.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('research')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === 'research' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Research ({researchList.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('planner')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === 'planner' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Content Planner ({plans.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('articles')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              subTab === 'articles' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Articles ({articles.length})</span>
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

      {subTab === 'research' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleRunResearch}
            className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-slate-900">Run Niche Research</h2>
            <div>
              <label htmlFor="res-niche" className="block text-xs font-medium text-slate-700 mb-1">
                Niche or Product Category
              </label>
              <input
                id="res-niche"
                required
                value={rNiche}
                onChange={(e) => setRNiche(e.target.value)}
                placeholder="Small apartment kitchen organization"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="res-aud" className="block text-xs font-medium text-slate-700 mb-1">
                Target Audience
              </label>
              <input
                id="res-aud"
                value={rAudience}
                onChange={(e) => setRAudience(e.target.value)}
                placeholder="Renters and urban minimalists"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="res-country" className="block text-xs font-medium text-slate-700 mb-1">
                Country
              </label>
              <input
                id="res-country"
                value={rCountry}
                onChange={(e) => setRCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="res-kw" className="block text-xs font-medium text-slate-700 mb-1">
                Seed Keywords (comma-separated)
              </label>
              <input
                id="res-kw"
                value={rKeywords}
                onChange={(e) => setRKeywords(e.target.value)}
                placeholder="pantry jars, counter caddy, spice rack"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
            >
              <Sparkles className="w-4 h-4" />
              <span>{busy ? 'Researching...' : 'Generate Research Report'}</span>
            </button>
          </form>

          <div className="xl:col-span-8 space-y-4">
            {researchList.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
                No research saved yet. Run a niche query to generate long-tail keywords,
                search intent classifications, content gaps, and seasonal Pinterest angles.
              </div>
            ) : (
              researchList.map((r) => (
                <section
                  key={r.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{r.niche}</h3>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {r.country} · Data Source:{' '}
                        <span className="font-mono font-medium text-amber-700">
                          {r.dataSource === 'ai_estimate'
                            ? 'AI Estimate (not live search volume)'
                            : 'Live API'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        apiFetch(`/api/research?id=${encodeURIComponent(r.id)}`, {
                          method: 'DELETE',
                        }).then(load)
                      }
                      aria-label={`Delete research ${r.niche}`}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">{r.summary}</p>

                  {r.keywords.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3">Keyword</th>
                            <th className="py-2 px-2">Intent</th>
                            <th className="py-2 px-2 text-right">Est. Score</th>
                            <th className="py-2 pl-2 text-right">Source</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {r.keywords.map((kw) => (
                            <tr key={kw.id}>
                              <td className="py-2 pr-3 font-medium text-slate-900">{kw.keyword}</td>
                              <td className="py-2 px-2 text-slate-600">{kw.searchIntent}</td>
                              <td className="py-2 px-2 text-right font-mono tabular-nums">
                                {kw.opportunityScore}
                              </td>
                              <td className="py-2 pl-2 text-right font-mono text-slate-500">
                                {kw.dataSource}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'planner' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-3.5">
            <h2 className="text-base font-semibold text-slate-900">
              Add or Generate Content Calendar
            </h2>
            <div>
              <label htmlFor="pl-topic" className="block text-xs font-medium text-slate-700 mb-1">
                Topic or Niche
              </label>
              <input
                id="pl-topic"
                value={pTopic}
                onChange={(e) => setPTopic(e.target.value)}
                placeholder="Cozy autumn entryway decor ideas"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="pl-kw" className="block text-xs font-medium text-slate-700 mb-1">
                Primary Keyword
              </label>
              <input
                id="pl-kw"
                value={pKeyword}
                onChange={(e) => setPKeyword(e.target.value)}
                placeholder="small entryway fall decor"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pl-board" className="block text-xs font-medium text-slate-700 mb-1">
                  Suggested Board
                </label>
                <input
                  id="pl-board"
                  value={pBoard}
                  onChange={(e) => setPBoard(e.target.value)}
                  placeholder="Home Entryway"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="pl-count" className="block text-xs font-medium text-slate-700 mb-1">
                  AI Bulk Count
                </label>
                <input
                  id="pl-count"
                  type="number"
                  min={1}
                  max={10}
                  value={pCount}
                  onChange={(e) => setPCount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCreatePlan('manual')}
                className="w-full py-2 px-4 text-xs font-semibold text-slate-900 border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                Add Manual Entry
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleCreatePlan('ai_generate')}
                className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
              >
                {busy ? 'Generating Calendar...' : `AI Generate ${pCount} Calendar Items`}
              </button>
            </div>
          </section>

          <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">
              Editorial Content Calendar ({plans.length})
            </h2>
            {plans.length === 0 ? (
              <p className="py-8 text-sm text-slate-500">
                No content plans created yet. Add an entry manually or generate a bulk calendar.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {plans.map((p) => (
                  <div key={p.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">{p.suggestedTitle}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Keyword: <span className="font-mono text-slate-700">{p.primaryKeyword}</span>
                        {' · '}Board: {p.suggestedBoard || 'Unassigned'}
                        {' · '}Target: <span className="font-mono tabular-nums">{p.targetPublishDate}</span>
                        {' · '}Status: <span className="font-medium text-slate-800">{p.status}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {p.status === 'planned' && (
                        <button
                          type="button"
                          onClick={() =>
                            apiFetch('/api/content-plans', {
                              method: 'PATCH',
                              body: JSON.stringify({ id: p.id, status: 'approved' }),
                            }).then(load)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200 hover:bg-emerald-50 rounded-md"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleGenerateArticle(undefined, p)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Write Article</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'articles' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-4 space-y-5">
            <form
              onSubmit={(e) => handleGenerateArticle(e)}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
            >
              <h2 className="text-base font-semibold text-slate-900">Draft SEO Article</h2>
              <div>
                <label htmlFor="art-topic" className="block text-xs font-medium text-slate-700 mb-1">
                  Article Topic / Title
                </label>
                <input
                  id="art-topic"
                  required
                  value={aTopic}
                  onChange={(e) => setATopic(e.target.value)}
                  placeholder="10 Minimalist Pantry Storage Layouts for Tiny Kitchens"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="art-kw" className="block text-xs font-medium text-slate-700 mb-1">
                  Target Keywords
                </label>
                <input
                  id="art-kw"
                  value={aKeywords}
                  onChange={(e) => setAKeywords(e.target.value)}
                  placeholder="minimalist pantry storage, small kitchen jars"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="art-voice" className="block text-xs font-medium text-slate-700 mb-1">
                  Brand Voice
                </label>
                <input
                  id="art-voice"
                  value={aVoice}
                  onChange={(e) => setAVoice(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
              >
                {busy ? 'Writing Article...' : 'Generate Full SEO Article'}
              </button>
            </form>

            <section className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 pb-2 border-b border-slate-100">
                Saved Articles ({articles.length})
              </h3>
              <ul className="divide-y divide-slate-100 mt-1">
                {articles.map((art) => (
                  <li key={art.id}>
                    <button
                      type="button"
                      onClick={() => setActiveArticleId(art.id)}
                      className={`w-full text-left py-2.5 text-xs ${
                        art.id === activeArticle?.id
                          ? 'text-rose-700 font-semibold'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      <div>{art.title}</div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                        {art.status} · {art.modelUsed || 'manual'}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <section className="xl:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            {!activeArticle ? (
              <p className="py-10 text-sm text-slate-500">
                Generate or select an article to preview formatted Markdown, SEO meta tags,
                duplicate alerts, rewrite controls, and WordPress draft publishing.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">{activeArticle.title}</h2>
                    <div className="text-xs text-slate-500 mt-1">
                      SEO Title: <span className="text-slate-700">{activeArticle.seoTitle}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Meta: {activeArticle.metaDescription}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(['rewrite', 'expand', 'seo_optimize'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        disabled={busy}
                        onClick={() => handleTransformArticle(activeArticle.id, m)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                      >
                        {m.replace('_', ' ')}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        apiFetch('/api/articles', {
                          method: 'PATCH',
                          body: JSON.stringify({
                            id: activeArticle.id,
                            action: 'publish_wordpress',
                            wpStatus: 'draft',
                          }),
                        })
                          .then(() => {
                            setNotice('Published draft to WordPress.');
                            load();
                          })
                          .catch((e) => setError(e.message))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Push WP Draft</span>
                    </button>
                  </div>
                </div>

                {activeArticle.duplicateWarning && (
                  <div className="p-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">
                    {activeArticle.duplicateWarning}
                  </div>
                )}

                <div className="prose prose-sm prose-slate max-w-none">
                  <Markdown>{activeArticle.contentMarkdown}</Markdown>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
