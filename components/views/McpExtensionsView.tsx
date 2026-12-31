'use client';

import { useEffect, useState, useCallback } from 'react';
import { Plus, RefreshCw, Play, Trash2, Puzzle } from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface McpToolRecord {
  id: string;
  name: string;
  description: string;
  inputSchemaJson: string;
  enabled: boolean;
  permissionLevel: string;
}

interface McpServerRecord {
  id: string;
  name: string;
  url: string;
  transport: string;
  authType: string;
  maskedAuth: string;
  status: string;
  lastError: string | null;
  tools: McpToolRecord[];
}

interface ExtensionRecord {
  id: string;
  name: string;
  version: string;
  category: string;
  description: string;
  capabilities: string[];
  dependencies: string[];
  permissions: string[];
}

export default function McpExtensionsView() {
  const [servers, setServers] = useState<McpServerRecord[]>([]);
  const [extensions, setExtensions] = useState<ExtensionRecord[]>([]);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [transport, setTransport] = useState<'streamable_http' | 'sse' | 'stdio'>('streamable_http');
  const [authType, setAuthType] = useState<'none' | 'bearer' | 'api_key'>('none');
  const [authToken, setAuthToken] = useState('');
  const [toolArgsJson, setToolArgsJson] = useState<Record<string, string>>({});
  const [toolOutput, setToolOutput] = useState<string | null>(null);
  const [depResolution, setDepResolution] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [mRes, eRes] = await Promise.all([
      apiFetch<{ servers: McpServerRecord[] }>('/api/mcp'),
      apiFetch<{ extensions: ExtensionRecord[] }>('/api/extensions'),
    ]);
    setServers(mRes.servers);
    setExtensions(eRes.extensions);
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

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/mcp', {
        method: 'POST',
        body: JSON.stringify({ name, url, transport, authType, authToken: authToken || undefined }),
      });
      setName('');
      setUrl('');
      setAuthToken('');
      setNotice('MCP server saved. Click "Connect & Discover Tools" to query tools/list live.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add MCP server');
    }
  };

  const handleDiscover = async (serverId: string) => {
    setBusyId(serverId);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ tools: Array<{ name: string }> }>('/api/mcp', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'discover', serverId }),
      });
      setNotice(`MCP server connected. Discovered ${res.tools.length} live tools.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MCP connection failed');
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const handleExecuteTool = async (toolId: string) => {
    setBusyId(toolId);
    setError(null);
    setToolOutput(null);
    try {
      const args = JSON.parse(toolArgsJson[toolId] || '{}') as Record<string, unknown>;
      const res = await apiFetch('/api/mcp', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'execute_tool', toolId, args }),
      });
      setToolOutput(JSON.stringify(res, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MCP tool execution failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteServer = async (id: string) => {
    await apiFetch(`/api/mcp?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await load();
  };

  const handleResolveExt = async (id: string) => {
    try {
      const res = await apiFetch<{ executionOrder: Array<{ id: string; name: string }> }>(
        `/api/extensions?resolve=${encodeURIComponent(id)}`,
      );
      setDepResolution(
        `Resolved dependency order for ${id}: ${res.executionOrder.map((x) => x.id).join(' → ')}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dependency resolution failed');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          MCP Server Manager & Extension Registry
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Register real Model Context Protocol servers over Streamable HTTP or SSE, discover
          tool schemas, enforce permissions, and inspect modular platform extensions.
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
        <form
          onSubmit={handleAddServer}
          className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">Register MCP Server</h2>
          <div>
            <label htmlFor="mcp-name" className="block text-xs font-medium text-slate-700 mb-1">
              Server Name
            </label>
            <input
              id="mcp-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Search Trends MCP / Image Tool MCP"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="mcp-transport" className="block text-xs font-medium text-slate-700 mb-1">
              Transport Type
            </label>
            <select
              id="mcp-transport"
              value={transport}
              onChange={(e) => setTransport(e.target.value as typeof transport)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="streamable_http">Streamable HTTP (JSON-RPC 2.0)</option>
              <option value="sse">Server-Sent Events (SSE)</option>
              <option value="stdio">Local stdio (self-hosted only)</option>
            </select>
          </div>
          <div>
            <label htmlFor="mcp-url" className="block text-xs font-medium text-slate-700 mb-1">
              Endpoint URL
            </label>
            <input
              id="mcp-url"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://mcp.yourdomain.com/mcp"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="mcp-auth-type" className="block text-xs font-medium text-slate-700 mb-1">
                Auth Scheme
              </label>
              <select
                id="mcp-auth-type"
                value={authType}
                onChange={(e) => setAuthType(e.target.value as typeof authType)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="none">None</option>
                <option value="bearer">Bearer Token</option>
                <option value="api_key">X-API-Key Header</option>
              </select>
            </div>
            <div>
              <label htmlFor="mcp-auth-token" className="block text-xs font-medium text-slate-700 mb-1">
                Credential (encrypted)
              </label>
              <input
                id="mcp-auth-token"
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>Add MCP Server</span>
          </button>
        </form>

        <div className="xl:col-span-7 space-y-4">
          {servers.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
              No MCP servers registered yet. Add a Streamable HTTP or SSE MCP server on the
              left to run live <code className="font-mono text-xs">initialize</code> and{' '}
              <code className="font-mono text-xs">tools/list</code> discovery.
            </div>
          ) : (
            servers.map((srv) => (
              <section
                key={srv.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{srv.name}</h3>
                    <div className="text-xs font-mono text-slate-500 mt-0.5">
                      {srv.transport} · {srv.url}
                    </div>
                    <div className="text-xs mt-1">
                      Status:{' '}
                      <span
                        className={
                          srv.status === 'connected'
                            ? 'text-emerald-700 font-semibold'
                            : srv.status === 'error'
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-600'
                        }
                      >
                        {srv.status}
                      </span>
                      {srv.lastError && (
                        <span className="text-red-600"> — {srv.lastError}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === srv.id}
                      onClick={() => handleDiscover(srv.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Connect & Discover Tools</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteServer(srv.id)}
                      aria-label={`Delete MCP server ${srv.name}`}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {srv.tools.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    {srv.tools.map((t) => (
                      <div key={t.id} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-semibold text-slate-900">{t.name}</span>
                          <span className="text-slate-500">Permission: {t.permissionLevel}</span>
                        </div>
                        <p className="text-xs text-slate-600">{t.description}</p>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={toolArgsJson[t.id] || '{}'}
                            onChange={(e) =>
                              setToolArgsJson((prev) => ({ ...prev, [t.id]: e.target.value }))
                            }
                            aria-label={`Arguments JSON for ${t.name}`}
                            className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => handleExecuteTool(t.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            <span>Invoke</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))
          )}

          {toolOutput && (
            <pre className="p-4 bg-slate-900 text-slate-100 rounded-xl text-xs font-mono overflow-x-auto">
              {toolOutput}
            </pre>
          )}
        </div>
      </div>

      {/* Plugin & Extension Registry */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Puzzle className="w-4 h-4 text-rose-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Modular Extension Registry ({extensions.length} Registered Modules)
            </h2>
          </div>
        </div>

        {depResolution && (
          <div className="p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800">
            {depResolution}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-4">Extension</th>
                <th className="py-2 px-3">Category</th>
                <th className="py-2 px-3">Capabilities</th>
                <th className="py-2 pl-3 text-right">Dependencies</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {extensions.map((ext) => (
                <tr key={ext.id} className="hover:bg-slate-50/70">
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-slate-900">{ext.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {ext.id} · v{ext.version}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-700 whitespace-nowrap">
                    {ext.category}
                  </td>
                  <td className="py-3 px-3 text-slate-600">
                    {ext.capabilities.join(' · ')}
                  </td>
                  <td className="py-3 pl-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleResolveExt(ext.id)}
                      className="text-xs font-medium text-rose-700 hover:underline"
                    >
                      Resolve ({ext.dependencies.length})
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
