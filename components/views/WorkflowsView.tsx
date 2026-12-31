'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Play,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  GitBranch,
  ArrowRight,
  Save,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface WorkflowNodeItem {
  id?: string;
  nodeKey: string;
  type: string;
  label: string;
  config: Record<string, unknown>;
  positionX: number;
  positionY: number;
  requireApproval: boolean;
}

interface WorkflowEdgeItem {
  id?: string;
  sourceNodeKey: string;
  targetNodeKey: string;
  conditionExpr: string;
  outputMapping: Record<string, string>;
}

interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  triggerType: string;
  enabled: boolean;
  requireApproval: boolean;
  scheduleCron: string;
  nodes: WorkflowNodeItem[];
  connections: WorkflowEdgeItem[];
}

interface ExecutionRecord {
  id: string;
  workflowId: string;
  status: string;
  waitingApprovalNodeKey: string | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
  nodeLogs: Array<{
    nodeKey: string;
    label: string;
    type: string;
    status: string;
    durationMs: number;
    output?: Record<string, unknown>;
    error?: string;
  }>;
}

const NODE_TYPES = [
  { value: 'trigger', label: 'Trigger Input' },
  { value: 'wordpress', label: 'WordPress Discovery' },
  { value: 'skill', label: 'Execute Skill' },
  { value: 'prompt', label: 'Execute Prompt' },
  { value: 'agent', label: 'Invoke AI Agent' },
  { value: 'mcp_tool', label: 'Invoke MCP Tool' },
  { value: 'pin_design', label: 'Generate Pin Designs' },
  { value: 'quality_check', label: 'Quality Check' },
  { value: 'condition', label: 'Condition Branch' },
  { value: 'approval', label: 'Human Approval Gate' },
  { value: 'publish_pinterest', label: 'Create / Queue Pin' },
  { value: 'sub_workflow', label: 'Nested Sub-Workflow' },
];

export default function WorkflowsView() {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [executions, setExecutions] = useState<ExecutionRecord[]>([]);
  const [selectedWfId, setSelectedWfId] = useState<string>('');
  const [editNodes, setEditNodes] = useState<WorkflowNodeItem[]>([]);
  const [editEdges, setEditEdges] = useState<WorkflowEdgeItem[]>([]);
  const [triggerPayload, setTriggerPayload] = useState(
    JSON.stringify(
      {
        product_name: 'Minimalist Ceramic Pour-Over Coffee Set',
        target_keyword: 'minimalist pour over coffee setup',
        target_audience: 'Home coffee enthusiasts',
        destination_url: 'https://example.com/ceramic-pour-over-set',
        website_url: 'https://example.com',
      },
      null,
      2,
    ),
  );
  const [newWfName, setNewWfName] = useState('');
  const [newNodeLabel, setNewNodeLabel] = useState('');
  const [newNodeType, setNewNodeType] = useState('agent');
  const [edgeSource, setEdgeSource] = useState('');
  const [edgeTarget, setEdgeTarget] = useState('');
  const [edgeCondition, setEdgeCondition] = useState('');
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeExecId, setActiveExecId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await apiFetch<{
      workflows: WorkflowRecord[];
      executions: ExecutionRecord[];
    }>('/api/workflows');
    setWorkflows(res.workflows);
    setExecutions(res.executions);
    if (res.workflows.length > 0) {
      setSelectedWfId((prev) => {
        const match = res.workflows.find((w) => w.id === prev) || res.workflows[0];
        setEditNodes(match.nodes);
        setEditEdges(match.connections);
        return match.id;
      });
    }
    if (res.executions.length > 0) {
      setActiveExecId((prev) => prev || res.executions[0].id);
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

  const selectedWf = workflows.find((w) => w.id === selectedWfId);
  const activeExec = executions.find((e) => e.id === activeExecId) || executions[0];

  const handleSelectWorkflow = (wf: WorkflowRecord) => {
    setSelectedWfId(wf.id);
    setEditNodes(wf.nodes);
    setEditEdges(wf.connections);
    setMessage(null);
    setError(null);
  };

  const handleCreateWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWfName.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{ id: string }>('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({
          name: newWfName.trim(),
          description: 'Custom Pinterest automation workflow',
        }),
      });
      setNewWfName('');
      setSelectedWfId(res.id);
      setMessage('Created new workflow pipeline.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create workflow');
    }
  };

  const handleAddNode = () => {
    if (!newNodeLabel.trim()) return;
    const key = `${newNodeType}_${Date.now().toString().slice(-4)}`;
    const nextNode: WorkflowNodeItem = {
      nodeKey: key,
      type: newNodeType,
      label: newNodeLabel.trim(),
      config: {},
      positionX: 60 + (editNodes.length % 4) * 220,
      positionY: 80 + Math.floor(editNodes.length / 4) * 160,
      requireApproval: newNodeType === 'approval',
    };
    const updatedNodes = [...editNodes, nextNode];
    const updatedEdges = [...editEdges];
    if (editNodes.length > 0) {
      updatedEdges.push({
        sourceNodeKey: editNodes[editNodes.length - 1].nodeKey,
        targetNodeKey: key,
        conditionExpr: '',
        outputMapping: {},
      });
    }
    setEditNodes(updatedNodes);
    setEditEdges(updatedEdges);
    setNewNodeLabel('');
  };

  const handleAddEdge = () => {
    if (!edgeSource || !edgeTarget || edgeSource === edgeTarget) return;
    setEditEdges((prev) => [
      ...prev,
      {
        sourceNodeKey: edgeSource,
        targetNodeKey: edgeTarget,
        conditionExpr: edgeCondition.trim(),
        outputMapping: {},
      },
    ]);
    setEdgeCondition('');
  };

  const handleRemoveNode = (nodeKey: string) => {
    setEditNodes((prev) => prev.filter((n) => n.nodeKey !== nodeKey));
    setEditEdges((prev) =>
      prev.filter((e) => e.sourceNodeKey !== nodeKey && e.targetNodeKey !== nodeKey),
    );
  };

  const handleSaveGraph = async () => {
    if (!selectedWf) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch('/api/workflows', {
        method: 'PUT',
        body: JSON.stringify({
          id: selectedWf.id,
          nodes: editNodes,
          connections: editEdges,
        }),
      });
      setMessage('Saved workflow DAG graph and validated acyclic execution order.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save graph');
    }
  };

  const handleRunWorkflow = async () => {
    if (!selectedWf) return;
    setError(null);
    setMessage(null);
    setRunning(true);
    try {
      let payloadObj: Record<string, unknown> = {};
      try {
        payloadObj = JSON.parse(triggerPayload) as Record<string, unknown>;
      } catch {
        throw new Error('Trigger payload must be valid JSON');
      }
      const res = await apiFetch<{ execution: ExecutionRecord }>('/api/workflows', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'execute',
          workflowId: selectedWf.id,
          triggerPayload: payloadObj,
        }),
      });
      setActiveExecId(res.execution.id);
      setMessage(
        res.execution.status === 'waiting_approval'
          ? `Execution paused at "${res.execution.waitingApprovalNodeKey}". Review step outputs and click Approve to finish.`
          : `Execution finished with status: ${res.execution.status}`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workflow execution error');
    } finally {
      setRunning(false);
    }
  };

  const handleApproval = async (executionId: string, decision: 'approve' | 'reject') => {
    setError(null);
    setMessage(null);
    setRunning(true);
    try {
      const res = await apiFetch<{ execution: ExecutionRecord }>('/api/workflows', {
        method: 'PATCH',
        body: JSON.stringify({ action: decision, executionId }),
      });
      setActiveExecId(res.execution.id);
      setMessage(
        decision === 'approve'
          ? `Approved and resumed execution. Final status: ${res.execution.status}.`
          : 'Execution rejected at approval gate.',
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval action failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Automation Workflow Builder & Runner
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Compose DAG workflows connecting skills, prompts, MCP tools, pin templates,
            conditions, and human approval gates. Runs live on the server engine.
          </p>
        </div>

        <form onSubmit={handleCreateWorkflow} className="flex items-center gap-2">
          <input
            type="text"
            value={newWfName}
            onChange={(e) => setNewWfName(e.target.value)}
            placeholder="New workflow name..."
            aria-label="New workflow name"
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-rose-700"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Workflow</span>
          </button>
        </form>
      </div>

      {message && (
        <div role="status" className="p-3.5 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {error}
        </div>
      )}

      {/* Workflow Selector Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {workflows.map((wf) => (
          <button
            key={wf.id}
            type="button"
            onClick={() => handleSelectWorkflow(wf)}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              wf.id === selectedWfId
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            {wf.name}
          </button>
        ))}
      </div>

      {selectedWf && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* DAG Pipeline Canvas & Editor */}
          <div className="xl:col-span-7 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {selectedWf.name}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {editNodes.length} nodes · {editEdges.length} connections · Schedule:{' '}
                    <span className="font-mono">{selectedWf.scheduleCron || 'manual'}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveGraph}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Graph</span>
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleRunWorkflow}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{running ? 'Running...' : 'Run Workflow'}</span>
                  </button>
                </div>
              </div>

              {/* Ordered Node Pipeline */}
              <div className="space-y-2.5">
                {editNodes.map((node, idx) => {
                  const outgoing = editEdges.filter((e) => e.sourceNodeKey === node.nodeKey);
                  return (
                    <div
                      key={node.nodeKey}
                      className="p-3.5 border border-slate-200 rounded-lg bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
                          <span>{String(idx + 1).padStart(2, '0')}</span>
                          <span aria-hidden="true">·</span>
                          <span>{node.type}</span>
                          <span aria-hidden="true">·</span>
                          <span>{node.nodeKey}</span>
                          {node.requireApproval && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 font-sans font-medium">
                                Approval Gate
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">
                          {node.label}
                        </div>
                        {outgoing.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono">
                            {outgoing.map((edge, ei) => (
                              <span key={`${edge.targetNodeKey}-${ei}`} className="inline-flex items-center gap-1">
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                                <span>{edge.targetNodeKey}</span>
                                {edge.conditionExpr && (
                                  <span className="text-amber-700">[{edge.conditionExpr}]</span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveNode(node.nodeKey)}
                        aria-label={`Remove node ${node.label}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 self-start sm:self-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Add Node & Conditional Connection Controls */}
              <div className="pt-4 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Add Workflow Node</div>
                  <select
                    value={newNodeType}
                    onChange={(e) => setNewNodeType(e.target.value)}
                    aria-label="New node type"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {NODE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newNodeLabel}
                      onChange={(e) => setNewNodeLabel(e.target.value)}
                      placeholder="Node label (e.g. SEO Review)"
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={handleAddNode}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                    >
                      Add Node
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>Add Conditional Edge</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={edgeSource}
                      onChange={(e) => setEdgeSource(e.target.value)}
                      aria-label="Source node"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">Source node</option>
                      {editNodes.map((n) => (
                        <option key={n.nodeKey} value={n.nodeKey}>
                          {n.nodeKey}
                        </option>
                      ))}
                    </select>
                    <select
                      value={edgeTarget}
                      onChange={(e) => setEdgeTarget(e.target.value)}
                      aria-label="Target node"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="">Target node</option>
                      {editNodes.map((n) => (
                        <option key={n.nodeKey} value={n.nodeKey}>
                          {n.nodeKey}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={edgeCondition}
                      onChange={(e) => setEdgeCondition(e.target.value)}
                      placeholder="Condition (e.g. quality_check.passed == true)"
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={handleAddEdge}
                      className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      Connect
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Trigger Payload Input */}
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <label
                htmlFor="wf-trigger-payload"
                className="block text-sm font-semibold text-slate-900 mb-2"
              >
                Trigger Input Payload (JSON)
              </label>
              <textarea
                id="wf-trigger-payload"
                rows={6}
                value={triggerPayload}
                onChange={(e) => setTriggerPayload(e.target.value)}
                className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-rose-700"
              />
            </section>
          </div>

          {/* Right Column: Live Execution Logs & Approval Controls */}
          <div className="xl:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="text-base font-semibold text-slate-900">
                  Execution Inspector
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {executions.length} runs logged
                </span>
              </div>

              {executions.length > 0 && (
                <div className="mt-3">
                  <label htmlFor="exec-selector" className="sr-only">
                    Select workflow execution
                  </label>
                  <select
                    id="exec-selector"
                    value={activeExec?.id || ''}
                    onChange={(e) => setActiveExecId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
                  >
                    {executions.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.status.toUpperCase()} · {new Date(ex.startedAt).toLocaleString()} · {ex.id.slice(0, 14)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!activeExec ? (
                <p className="py-8 text-sm text-slate-500">
                  Run a workflow to inspect real step-by-step execution timings, outputs,
                  generated pin variations, and approval gates.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="text-xs font-medium">
                      Status:{' '}
                      <span
                        className={
                          activeExec.status === 'completed'
                            ? 'text-emerald-700 font-semibold'
                            : activeExec.status === 'waiting_approval'
                              ? 'text-amber-700 font-semibold'
                              : 'text-red-700 font-semibold'
                        }
                      >
                        {activeExec.status}
                      </span>
                    </div>

                    {activeExec.status === 'waiting_approval' && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => handleApproval(activeExec.id, 'approve')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve Execution</span>
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => handleApproval(activeExec.id, 'reject')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Reject</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
                    {activeExec.nodeLogs.map((log, i) => (
                      <div
                        key={`${log.nodeKey}-${i}`}
                        className="p-3 border border-slate-200 rounded-lg text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {log.label}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {log.durationMs}ms
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-slate-500">
                          <span className="font-mono">{log.nodeKey}</span>
                          <span aria-hidden="true">·</span>
                          {log.status === 'completed' && (
                            <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> Completed
                            </span>
                          )}
                          {log.status === 'waiting_approval' && (
                            <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" /> Paused for Approval
                            </span>
                          )}
                          {log.status === 'failed' && (
                            <span className="text-red-700 font-medium inline-flex items-center gap-1">
                              <XCircle className="w-3 h-3" /> Failed
                            </span>
                          )}
                          {log.status === 'skipped' && (
                            <span className="text-slate-500">Skipped</span>
                          )}
                        </div>
                        {log.error && (
                          <div className="text-red-700 bg-red-50 p-2 rounded font-mono">
                            {log.error}
                          </div>
                        )}
                        {log.output && (
                          <pre className="p-2 bg-slate-50 border border-slate-100 rounded font-mono text-[11px] text-slate-700 overflow-x-auto max-h-36">
                            {JSON.stringify(log.output, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
