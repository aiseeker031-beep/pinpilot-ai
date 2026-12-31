'use client';

import { useState } from 'react';
import { Lock, ShieldCheck, ArrowRight, KeyRound } from 'lucide-react';
import { apiFetch, setAuthToken } from '@/lib/client/api';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
}

interface AuthGateProps {
  requiresSetup: boolean;
  hasEnvPasscode: boolean;
  onAuthenticated: (user: SessionUser) => void;
}

export default function AuthGate({
  requiresSetup,
  hasEnvPasscode,
  onAuthenticated,
}: AuthGateProps) {
  const [mode, setMode] = useState<'setup' | 'login' | 'passcode'>(
    requiresSetup ? 'setup' : hasEnvPasscode ? 'passcode' : 'login',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const payload =
        mode === 'setup'
          ? { action: 'bootstrap', name, email, password }
          : mode === 'passcode'
            ? { action: 'passcode_login', passcode }
            : { action: 'login', email, password };

      const res = await apiFetch<{ token: string; user: SessionUser }>('/api/auth', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Context Panel */}
      <div className="lg:w-5/12 bg-slate-900 text-slate-100 p-8 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="text-lg font-bold tracking-tight text-white">PinPilot AI</div>
          <h1 className="mt-12 text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight">
            Universal Pinterest automation built on open standards.
          </h1>
          <p className="mt-5 text-slate-300 text-base leading-relaxed max-w-md">
            Connect any AI provider protocol, discover MCP tools, chain reusable skills,
            sync WordPress catalogs, design 1000×1500 pins, and publish through real
            Pinterest API v5 workflows with human approval gates.
          </p>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800 space-y-3 text-sm text-slate-400">
          <div className="flex items-center gap-2.5 text-slate-200 font-medium">
            <ShieldCheck className="w-4 h-4 text-rose-400 shrink-0" />
            <span>Zero-cost local SQLite + encrypted server-side credential vault</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Session tokens stay strictly in memory. API keys, WordPress application
            passwords, and Pinterest OAuth tokens are encrypted at rest with AES-256-GCM.
          </p>
        </div>
      </div>

      {/* Right Form Panel */}
      <main className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <Lock className="w-3.5 h-3.5 text-rose-700" />
            <span>
              {mode === 'setup'
                ? 'First-Run Workspace Setup'
                : mode === 'passcode'
                  ? 'Administrator Passcode Sign-In'
                  : 'Workspace Operator Sign-In'}
            </span>
          </div>

          <h2 className="mt-2 text-2xl font-bold text-slate-900">
            {mode === 'setup'
              ? 'Claim Administrator Account'
              : 'Sign in to PinPilot AI'}
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            {mode === 'setup'
              ? 'Create the initial workspace administrator to unlock the automation platform. This one-time setup locks automatically once claimed.'
              : 'Authenticate to access workflows, providers, MCP servers, and publishing schedules.'}
          </p>

          {!requiresSetup && hasEnvPasscode && (
            <div className="mt-5 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setMode('passcode')}
                className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'passcode'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin Passcode
              </button>
              <button
                type="button"
                onClick={() => setMode('login')}
                className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Email & Password
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'setup' && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-700"
                />
              </div>
            )}

            {mode !== 'passcode' && (
              <>
                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Work Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@yourdomain.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-700"
                  />
                </div>
                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Password {mode === 'setup' ? '(minimum 8 characters)' : ''}
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={mode === 'setup' ? 8 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-700"
                  />
                </div>
              </>
            )}

            {mode === 'passcode' && (
              <div>
                <label
                  htmlFor="auth-passcode"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Server Admin Passcode
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    id="auth-passcode"
                    type="password"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter PINPILOT_ADMIN_PASSCODE"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-700"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-rose-700 hover:bg-rose-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'setup'
                    ? 'Create Admin Account & Enter'
                    : 'Sign In'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
