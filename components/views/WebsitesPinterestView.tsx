'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Plus,
  RefreshCw,
  Globe,
  ExternalLink,
  CalendarClock,
  Send,
  Trash2,
  KeyRound,
  Play,
} from 'lucide-react';
import { apiFetch } from '@/lib/client/api';

interface WebsiteRecord {
  id: string;
  name: string;
  url: string;
  niche: string;
  status: string;
  lastSyncedAt: string | null;
  wordpress: {
    restBaseUrl: string;
    username: string;
    maskedAppPassword: string;
    status: string;
    lastError: string | null;
  } | null;
  indexedItems: Array<{
    id: string;
    title: string;
    itemType: string;
    url: string;
  }>;
}

interface PinterestAccountRecord {
  id: string;
  accountName: string;
  username: string;
  accountType: string;
  status: string;
  rateLimitRemaining: number | null;
  lastError: string | null;
  boards: Array<{
    id: string;
    externalBoardId: string;
    name: string;
    privacy: string;
    pinCount: number;
  }>;
}

interface PinRecord {
  id: string;
  title: string;
  destinationUrl: string;
  status: string;
  errorMessage: string | null;
  externalPinId: string | null;
  createdAt: string;
}

interface JobRecord {
  id: string;
  pinId: string;
  pinTitle: string;
  scheduledFor: string;
  timezone: string;
  recurrenceRule: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
}

export default function WebsitesPinterestView() {
  const [subTab, setSubTab] = useState<'websites' | 'pinterest' | 'scheduler'>('websites');
  const [websites, setWebsites] = useState<WebsiteRecord[]>([]);
  const [oauthConfigured, setOauthConfigured] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [accounts, setAccounts] = useState<PinterestAccountRecord[]>([]);
  const [pins, setPins] = useState<PinRecord[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);

  // Website form
  const [siteName, setSiteName] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [siteNiche, setSiteNiche] = useState('');
  const [wpUser, setWpUser] = useState('');
  const [wpPass, setWpPass] = useState('');

  // Pinterest direct token & board create
  const [directToken, setDirectToken] = useState('');
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardAccId, setNewBoardAccId] = useState('');

  // Scheduler form
  const [schedPinId, setSchedPinId] = useState('');
  const [schedAccountId, setSchedAccountId] = useState('');
  const [schedBoardId, setSchedBoardId] = useState('');
  const [schedTime, setSchedTime] = useState(() =>
    new Date(Date.now() + 30 * 60_000).toISOString().slice(0, 16),
  );
  const [schedTz, setSchedTz] = useState('Asia/Karachi');
  const [schedRecurrence, setSchedRecurrence] = useState<'none' | 'daily' | 'weekly'>('none');

  const [busy, setBusy] = useState(false);
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    const [wRes, pRes, jRes] = await Promise.all([
      apiFetch<{ websites: WebsiteRecord[] }>('/api/websites'),
      apiFetch<{
        oauthConfigured: boolean;
        callbackUrl: string;
        accounts: PinterestAccountRecord[];
        pins: PinRecord[];
      }>('/api/pinterest'),
      apiFetch<{ jobs: JobRecord[] }>('/api/scheduler'),
    ]);
    setWebsites(wRes.websites);
    setOauthConfigured(pRes.oauthConfigured);
    setCallbackUrl(pRes.callbackUrl);
    setAccounts(pRes.accounts);
    setPins(pRes.pins);
    setJobs(jRes.jobs);
    if (pRes.accounts[0]) {
      setNewBoardAccId((prev) => prev || pRes.accounts[0].id);
      setSchedAccountId((prev) => prev || pRes.accounts[0].id);
      if (pRes.accounts[0].boards[0]) {
        setSchedBoardId((prev) => prev || pRes.accounts[0].boards[0].id);
      }
    }
    if (pRes.pins[0]) {
      setSchedPinId((prev) => prev || pRes.pins[0].id);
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

  // Strict same-origin OAuth popup message listener
  useEffect(() => {
    const stopPoll = () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPoll();
        popupRef.current = null;
        setConnectingOAuth(false);
        setNotice('Pinterest account connected via OAuth 2.0.');
        load();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPoll();
        popupRef.current = null;
        setConnectingOAuth(false);
        setError(event.data.error || 'Pinterest OAuth failed');
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopPoll();
    };
  }, [load]);

  const handleAddWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/websites', {
        method: 'POST',
        body: JSON.stringify({
          name: siteName,
          url: siteUrl,
          niche: siteNiche,
          wpUsername: wpUser || undefined,
          wpAppPassword: wpPass || undefined,
        }),
      });
      setSiteName('');
      setSiteUrl('');
      setSiteNiche('');
      setWpUser('');
      setWpPass('');
      setNotice('Website & WordPress configuration saved securely.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save website');
    }
  };

  const handleWebsiteAction = async (websiteId: string, action: 'test_wp' | 'discover') => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<Record<string, unknown>>('/api/websites', {
        method: 'PATCH',
        body: JSON.stringify({ websiteId, action }),
      });
      if (action === 'test_wp') {
        setNotice(`WordPress REST API connected (${res.totalPosts ?? 0} public posts reachable).`);
      } else {
        setNotice(
          `Discovery finished: ${res.discoveredCount ?? 0} items found, ${res.inserted ?? 0} newly indexed, ${res.duplicatesSkipped ?? 0} duplicates skipped.`,
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Website action failed');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleConnectPinterestOAuth = async () => {
    setError(null);
    setConnectingOAuth(true);
    try {
      const res = await apiFetch<{ url: string }>('/api/pinterest/auth/url');
      const popup = window.open(res.url, 'pinterest_oauth', 'width=620,height=720');
      if (!popup) {
        setConnectingOAuth(false);
        setError('Popup blocked. Please allow popups for this site to connect Pinterest.');
        return;
      }
      popupRef.current = popup;
      pollRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (pollRef.current !== null) window.clearInterval(pollRef.current);
          pollRef.current = null;
          popupRef.current = null;
          setConnectingOAuth(false);
          load();
        }
      }, 600);
    } catch (err) {
      setConnectingOAuth(false);
      setError(err instanceof Error ? err.message : 'Could not initiate Pinterest OAuth');
    }
  };

  const handleConnectDirectToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ username: string }>('/api/pinterest', {
        method: 'POST',
        body: JSON.stringify({ action: 'connect_token', accessToken: directToken }),
      });
      setDirectToken('');
      setNotice(`Verified and connected Pinterest account @${res.username}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pinterest token verification failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBoardAccId || !newBoardName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/pinterest', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_board',
          accountId: newBoardAccId,
          name: newBoardName.trim(),
        }),
      });
      setNewBoardName('');
      setNotice('Board created on Pinterest via v5 API.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Board creation failed');
    } finally {
      setBusy(false);
    }
  };

  const handleScheduleJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/scheduler', {
        method: 'POST',
        body: JSON.stringify({
          pinId: schedPinId,
          accountId: schedAccountId || undefined,
          boardId: schedBoardId || undefined,
          scheduledFor: new Date(schedTime).toISOString(),
          timezone: schedTz,
          recurrenceRule: schedRecurrence,
        }),
      });
      setNotice('Publishing job added to persistent SQLite queue.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scheduling failed');
    }
  };

  const handleRunSchedulerTick = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        report: { processed: number; succeeded: number; failed: number; skipped: number };
      }>('/api/scheduler/tick', { method: 'POST' });
      const r = res.report;
      setNotice(
        `Scheduler tick completed: ${r.processed} processed, ${r.succeeded} published, ${r.failed} failed, ${r.skipped} skipped.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Scheduler tick error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Websites, Pinterest & Publishing Scheduler
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Connect WordPress sites, authenticate official Pinterest API v5 accounts, manage
            boards, and run a persistent platform-independent publishing queue.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          {[
            { id: 'websites', label: `Websites (${websites.length})` },
            { id: 'pinterest', label: `Pinterest (${accounts.length})` },
            { id: 'scheduler', label: `Scheduler (${jobs.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {t.label}
            </button>
          ))}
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

      {subTab === 'websites' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAddWebsite}
            className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-slate-900">
              Add Website / WordPress Site
            </h2>
            <div>
              <label htmlFor="site-name" className="block text-xs font-medium text-slate-700 mb-1">
                Website Name
              </label>
              <input
                id="site-name"
                required
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                placeholder="Nordic Home Journal"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="site-url" className="block text-xs font-medium text-slate-700 mb-1">
                Website URL
              </label>
              <input
                id="site-url"
                type="url"
                required
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="site-niche" className="block text-xs font-medium text-slate-700 mb-1">
                Primary Niche
              </label>
              <input
                id="site-niche"
                value={siteNiche}
                onChange={(e) => setSiteNiche(e.target.value)}
                placeholder="Minimalist interior design & kitchen organization"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="wp-user" className="block text-xs font-medium text-slate-700 mb-1">
                  WP Username (optional)
                </label>
                <input
                  id="wp-user"
                  value={wpUser}
                  onChange={(e) => setWpUser(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="wp-pass" className="block text-xs font-medium text-slate-700 mb-1">
                  WP Application Password
                </label>
                <input
                  id="wp-pass"
                  type="password"
                  value={wpPass}
                  onChange={(e) => setWpPass(e.target.value)}
                  placeholder="Encrypted server-side"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              <span>Connect Website</span>
            </button>
          </form>

          <div className="xl:col-span-7 space-y-4">
            {websites.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
                No websites added yet. Add any public website or WordPress installation to
                test REST API access, discover sitemap/RSS content, and publish drafts.
              </div>
            ) : (
              websites.map((site) => (
                <section
                  key={site.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <Globe className="w-4 h-4 text-slate-400" />
                        <h3 className="text-base font-semibold text-slate-900">{site.name}</h3>
                      </div>
                      <div className="text-xs font-mono text-slate-500 mt-0.5">{site.url}</div>
                      <div className="text-xs text-slate-500 mt-1">
                        WP API: <span className="font-medium text-slate-700">{site.wordpress?.status || 'untested'}</span>
                        {' · '}Indexed items:{' '}
                        <span className="font-mono tabular-nums text-slate-800">{site.indexedItems.length}</span>
                        {site.wordpress?.lastError && (
                          <span className="text-red-600"> — {site.wordpress.lastError}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleWebsiteAction(site.id, 'test_wp')}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                      >
                        Test WP API
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleWebsiteAction(site.id, 'discover')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Discover Content</span>
                      </button>
                    </div>
                  </div>

                  {site.indexedItems.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-1.5 max-h-44 overflow-y-auto">
                      {site.indexedItems.slice(0, 8).map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between text-xs py-1"
                        >
                          <span className="font-medium text-slate-800 truncate pr-3">
                            {item.title}
                          </span>
                          <span className="font-mono text-slate-400 shrink-0">{item.itemType}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'pinterest' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-5 space-y-5">
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">
                Official Pinterest OAuth 2.0
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                Authenticates directly with Pinterest API v5 using popup OAuth. Configure{' '}
                <code className="font-mono">PINTEREST_CLIENT_ID</code> and{' '}
                <code className="font-mono">PINTEREST_CLIENT_SECRET</code> in Secrets and
                register this exact callback URL in your Pinterest Developer App:
              </p>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 break-all">
                {typeof window !== 'undefined'
                  ? `${window.location.origin}/auth/callback`
                  : callbackUrl}
              </div>
              <div className="text-xs text-slate-500">
                Server OAuth credentials status:{' '}
                <span className={oauthConfigured ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                  {oauthConfigured ? 'Configured' : 'Not configured in Secrets'}
                </span>
              </div>
              <button
                type="button"
                disabled={connectingOAuth}
                onClick={handleConnectPinterestOAuth}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg"
              >
                <ExternalLink className="w-4 h-4" />
                <span>{connectingOAuth ? 'Connecting...' : 'Connect Pinterest via OAuth'}</span>
              </button>
            </section>

            <form
              onSubmit={handleConnectDirectToken}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <KeyRound className="w-4 h-4 text-rose-700" />
                <span>Or Verify Pinterest API v5 Access Token</span>
              </div>
              <p className="text-xs text-slate-500">
                Token is verified live against <code className="font-mono">/v5/user_account</code> and encrypted server-side.
              </p>
              <input
                type="password"
                required
                value={directToken}
                onChange={(e) => setDirectToken(e.target.value)}
                placeholder="pina_..."
                aria-label="Pinterest API v5 Access Token"
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2 px-4 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Verify & Connect Token
              </button>
            </form>
          </div>

          <div className="xl:col-span-7 space-y-4">
            {accounts.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
                No Pinterest accounts connected yet. PinPilot AI never simulates Pinterest
                publishing — connect a real Pinterest Business or Sandbox account on the left to
                sync boards, publish live pins, and retrieve official v5 analytics.
              </div>
            ) : (
              accounts.map((acc) => (
                <section
                  key={acc.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {acc.accountName} (@{acc.username})
                      </h3>
                      <div className="text-xs text-slate-500">
                        {acc.accountType} · Status:{' '}
                        <span className="font-semibold text-emerald-700">{acc.status}</span>
                        {acc.rateLimitRemaining !== null && (
                          <span> · Rate limit remaining: {acc.rateLimitRemaining}</span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        apiFetch('/api/pinterest', {
                          method: 'PATCH',
                          body: JSON.stringify({ action: 'sync_boards', accountId: acc.id }),
                        }).then(load)
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sync Boards</span>
                    </button>
                  </div>

                  <div className="text-xs text-slate-600">
                    Boards ({acc.boards.length}):{' '}
                    {acc.boards.map((b) => `${b.name} (${b.pinCount})`).join(' · ') || 'None synced'}
                  </div>

                  <form onSubmit={handleCreateBoard} className="flex gap-2">
                    <input
                      value={newBoardName}
                      onChange={(e) => {
                        setNewBoardAccId(acc.id);
                        setNewBoardName(e.target.value);
                      }}
                      placeholder="New Pinterest board name..."
                      className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md whitespace-nowrap"
                    >
                      Create Board
                    </button>
                  </form>
                </section>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'scheduler' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-5 space-y-5">
            <form
              onSubmit={handleScheduleJob}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3.5"
            >
              <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <CalendarClock className="w-4 h-4 text-rose-700" />
                <span>Schedule Persistent Publishing Job</span>
              </div>
              <div>
                <label htmlFor="sch-pin" className="block text-xs font-medium text-slate-700 mb-1">
                  Pin to Schedule
                </label>
                <select
                  id="sch-pin"
                  required
                  value={schedPinId}
                  onChange={(e) => setSchedPinId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select a pin draft...</option>
                  {pins.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.status})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="sch-time" className="block text-xs font-medium text-slate-700 mb-1">
                    Publish Date & Time
                  </label>
                  <input
                    id="sch-time"
                    type="datetime-local"
                    required
                    value={schedTime}
                    onChange={(e) => setSchedTime(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="sch-tz" className="block text-xs font-medium text-slate-700 mb-1">
                    Timezone
                  </label>
                  <input
                    id="sch-tz"
                    value={schedTz}
                    onChange={(e) => setSchedTz(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="sch-rec" className="block text-xs font-medium text-slate-700 mb-1">
                  Recurrence
                </label>
                <select
                  id="sch-rec"
                  value={schedRecurrence}
                  onChange={(e) => setSchedRecurrence(e.target.value as typeof schedRecurrence)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="none">One-time</option>
                  <option value="daily">Daily recurring</option>
                  <option value="weekly">Weekly recurring</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg"
              >
                <Send className="w-4 h-4" />
                <span>Enqueue Publishing Job</span>
              </button>
            </form>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="text-xs font-semibold text-slate-900">
                Headless External Cron Endpoint (Browser-Independent)
              </div>
              <p className="text-xs text-slate-600">
                Trigger due jobs automatically from GitHub Actions, Vercel Cron, or Cloudflare
                Workers without keeping your browser open:
              </p>
              <pre className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] font-mono overflow-x-auto">
{`curl -X POST "$APP_URL/api/scheduler/tick" \\
  -H "X-Cron-Secret: $CRON_SECRET"`}
              </pre>
            </section>
          </div>

          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <h2 className="text-base font-semibold text-slate-900">
                Persistent Publishing Queue ({jobs.length})
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={handleRunSchedulerTick}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Run Scheduler Tick Now</span>
              </button>
            </div>

            {jobs.length === 0 ? (
              <p className="py-8 text-sm text-slate-500">
                Queue is empty. Generate a pin or execute a workflow to enqueue publishing jobs.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">Pin</th>
                      <th className="py-2 px-2">Scheduled ({schedTz})</th>
                      <th className="py-2 px-2">Status</th>
                      <th className="py-2 pl-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {jobs.map((j) => (
                      <tr key={j.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-slate-900">{j.pinTitle}</div>
                          {j.lastError && (
                            <div className="text-[11px] text-red-600 mt-0.5">{j.lastError}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {new Date(j.scheduledFor).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-2 font-medium whitespace-nowrap">
                          <span
                            className={
                              j.status === 'completed'
                                ? 'text-emerald-700'
                                : j.status === 'failed'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }
                          >
                            {j.status} ({j.attempts}/{j.maxAttempts})
                          </span>
                        </td>
                        <td className="py-2.5 pl-2 text-right whitespace-nowrap space-x-2">
                          {j.status === 'failed' && (
                            <button
                              type="button"
                              onClick={() =>
                                apiFetch('/api/scheduler', {
                                  method: 'PATCH',
                                  body: JSON.stringify({ id: j.id, action: 'retry' }),
                                }).then(load)
                              }
                              className="text-rose-700 hover:underline"
                            >
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              apiFetch(`/api/scheduler?id=${encodeURIComponent(j.id)}`, {
                                method: 'DELETE',
                              }).then(load)
                            }
                            aria-label={`Delete job ${j.pinTitle}`}
                            className="text-slate-400 hover:text-red-600 inline-flex"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
