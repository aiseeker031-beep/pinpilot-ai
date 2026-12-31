'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface DashboardData {
  counts: {
    aiProviders: number;
    mcpServers: number;
    skills: number;
    prompts: number;
    websites: number;
    pinterestAccounts: number;
    articles: number;
    pins: number;
    queuedJobs: number;
    workflows: number;
    pendingApprovals: number;
    agents: number;
  };
  recentExecutions: Array<{
    id: string;
    workflowId: string;
    workflowName: string;
    status: string;
    waitingApprovalNodeKey: string | null;
    startedAt: string;
    completedAt: string | null;
    error: string | null;
    stepCount: number;
  }>;
  pendingApprovals: Array<{
    executionId: string;
    workflowId: string;
    workflowName: string;
    nodeKey: string | null;
    startedAt: string;
  }>;
}

export default function OverviewView({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<DashboardData>('/api/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const handleDecision = async (executionId: string, decision: 'approve' | 'reject') => {
    setBusyId(executionId);
    setFeedback(null);
    try {
      await apiFetch('/api/workflows', {
        method: 'PATCH',
        body: JSON.stringify({ action: decision, executionId }),
      });
      setFeedback(
        decision === 'approve'
          ? 'Workflow execution approved and resumed to completion.'
          : 'Workflow execution rejected.',
      );
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-white border border-slate-200 rounded-xl" />
          ))}
        </div>
        <div className="h-64 bg-white border border-slate-200 rounded-xl" />
      </div>
    );
  }

  const counts = data?.counts;

  const metricCells = [
    { label: 'Active AI Providers', value: counts?.aiProviders ?? 0, nav: 'providers' },
    { label: 'Specialized Agents', value: counts?.agents ?? 0, nav: 'agents' },
    { label: 'Automation Workflows', value: counts?.workflows ?? 0, nav: 'workflows' },
    { label: 'Pending Approvals', value: counts?.pendingApprovals ?? 0, nav: 'workflows' },
    { label: 'Websites Connected', value: counts?.websites ?? 0, nav: 'websites' },
    { label: 'Pinterest Accounts', value: counts?.pinterestAccounts ?? 0, nav: 'websites' },
    { label: 'Articles & Pins', value: (counts?.articles ?? 0) + (counts?.pins ?? 0), nav: 'pins' },
    { label: 'Queued Publish Jobs', value: counts?.queuedJobs ?? 0, nav: 'websites' },
  ];

  return (
    <div className="space-y-8">
      {/* Hero Summary Row */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Pinterest Automation Command Center
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
            Every metric below reflects live SQLite records. Launch a workflow, configure
            custom AI providers, discover MCP tools, or review pending publishing approvals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('workflows')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            <span>Open Workflow Runner</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div
          role="status"
          className="p-3.5 text-sm text-slate-800 bg-white border border-slate-300 rounded-lg"
        >
          {feedback}
        </div>
      )}

      {/* Structured Stat Grid (Zero nested cards, hairline dividers) */}
      <section aria-label="Workspace metrics" className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {metricCells.slice(0, 4).map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => onNavigate(m.nav)}
              className="p-5 text-left hover:bg-slate-50/80 transition-colors group"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{m.label}</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {m.value}
              </div>
            </button>
          ))}
        </div>
        <div className="border-t border-slate-200 grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {metricCells.slice(4, 8).map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => onNavigate(m.nav)}
              className="p-5 text-left hover:bg-slate-50/80 transition-colors group"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{m.label}</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-slate-400" />
              </div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {m.value}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Two-Column Action & Execution Log Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Pending Human Approvals */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">
              Pending Approval Gates
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {data?.pendingApprovals.length ?? 0} awaiting
            </span>
          </div>

          {!data?.pendingApprovals.length ? (
            <div className="py-8 text-sm text-slate-500">
              No workflow runs are currently paused for approval. Execute a workflow with
              an approval node to review drafts before queueing.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 mt-2">
              {data.pendingApprovals.map((item) => (
                <li key={item.executionId} className="py-4 space-y-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {item.workflowName}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                      Gate: {item.nodeKey || 'approval'} · Started{' '}
                      {new Date(item.startedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === item.executionId}
                      onClick={() => handleDecision(item.executionId, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve & Resume</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.executionId}
                      onClick={() => handleDecision(item.executionId, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Recent Workflow Executions Table */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">
              Recent Workflow Executions
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('workflows')}
              className="text-xs font-medium text-rose-700 hover:text-rose-800 whitespace-nowrap"
            >
              View all workflows
            </button>
          </div>

          {!data?.recentExecutions.length ? (
            <div className="py-8 text-sm text-slate-500">
              No executions recorded yet. Open Workflow Builder and click &ldquo;Run
              Workflow&rdquo; on the pre-configured campaign pipeline to inspect real step logs.
            </div>
          ) : (
            <div className="overflow-x-auto mt-2">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-4">Workflow</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Steps</th>
                    <th className="py-2.5 pl-3 text-right">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.recentExecutions.map((ex) => (
                    <tr key={ex.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {ex.workflowName}
                      </td>
                      <td className="py-3 px-3 text-xs font-medium">
                        {ex.status === 'completed' && (
                          <span className="inline-flex items-center gap-1 text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Completed
                          </span>
                        )}
                        {ex.status === 'waiting_approval' && (
                          <span className="inline-flex items-center gap-1 text-amber-700">
                            <Clock className="w-3.5 h-3.5" /> Waiting Approval
                          </span>
                        )}
                        {(ex.status === 'failed' || ex.status === 'rejected') && (
                          <span className="inline-flex items-center gap-1 text-red-700">
                            <XCircle className="w-3.5 h-3.5" /> {ex.status}
                          </span>
                        )}
                        {ex.status === 'running' && (
                          <span className="text-slate-600">Running</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-600">
                        {ex.stepCount}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                        {new Date(ex.startedAt).toLocaleTimeString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Platform Lifecycle Quick Navigation */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-slate-900">
          End-to-End Automation Modules
        </h2>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
          {[
            {
              title: '1. Research & Content Plan',
              desc: 'Discover Pinterest niches, intent keywords, and editorial calendars.',
              tab: 'content',
            },
            {
              title: '2. Article & Pin Studio',
              desc: 'Draft SEO articles and render 1000×1500 Pinterest visual variations.',
              tab: 'pins',
            },
            {
              title: '3. Skills, Prompts & MCP',
              desc: 'Upload SKILL.md/ZIP packages, chain prompts, and discover MCP tools.',
              tab: 'skills',
            },
            {
              title: '4. WordPress & Pinterest',
              desc: 'Connect sites, authenticate Pinterest API v5, and run scheduled queues.',
              tab: 'websites',
            },
          ].map((card) => (
            <button
              key={card.title}
              type="button"
              onClick={() => onNavigate(card.tab)}
              className="p-4 text-left border border-slate-200 rounded-lg hover:border-slate-300 hover:bg-slate-50 transition-colors"
            >
              <div className="font-semibold text-slate-900">{card.title}</div>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{card.desc}</p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
