'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  LayoutDashboard,
  GitBranch,
  Bot,
  Layers,
  Server,
  Globe,
  FileText,
  Image as ImageIcon,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '@/lib/client/api';
import AuthGate, { SessionUser } from '@/components/AuthGate';
import OverviewView from '@/components/views/OverviewView';
import WorkflowsView from '@/components/views/WorkflowsView';
import ProvidersSettingsView from '@/components/views/ProvidersSettingsView';
import SkillsPromptsView from '@/components/views/SkillsPromptsView';
import McpExtensionsView from '@/components/views/McpExtensionsView';
import WebsitesPinterestView from '@/components/views/WebsitesPinterestView';
import ContentStudioView from '@/components/views/ContentStudioView';
import {
  PinStudioView,
  AgentsView,
  AnalyticsView,
} from '@/components/views/PinsAnalyticsAgentsView';

const NAV_GROUPS = [
  {
    title: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutDashboard },
      { id: 'workflows', label: 'Workflow Builder', icon: GitBranch },
      { id: 'agents', label: 'AI Agents', icon: Bot },
    ],
  },
  {
    title: 'Marketing Lifecycle',
    items: [
      { id: 'content', label: 'Research & Articles', icon: FileText },
      { id: 'pins', label: 'Pin Studio', icon: ImageIcon },
      { id: 'websites', label: 'Websites & Pinterest', icon: Globe },
      { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Extensibility',
    items: [
      { id: 'skills', label: 'Skills & Prompts', icon: Layers },
      { id: 'mcp', label: 'MCP & Extensions', icon: Server },
      { id: 'providers', label: 'AI Providers & Settings', icon: Settings },
    ],
  },
];

const LABELS: Record<string, string> = {
  overview: 'Overview',
  workflows: 'Workflow Builder',
  agents: 'AI Agents',
  content: 'Research, Planner & Articles',
  pins: 'Pin Design Studio',
  websites: 'Websites, Pinterest & Scheduler',
  analytics: 'Analytics & Optimization',
  skills: 'Skills & Prompts',
  mcp: 'MCP Servers & Extensions',
  providers: 'AI Providers & Settings',
};

export default function PinPilotShell() {
  const [booting, setBooting] = useState(true);
  const [requiresSetup, setRequiresSetup] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    apiFetch<{
      authenticated: boolean;
      user: SessionUser | null;
      requiresSetup: boolean;
      hasEnvPasscode: boolean;
    }>('/api/auth')
      .then((res) => {
        setRequiresSetup(res.requiresSetup);
        setHasEnvPasscode(res.hasEnvPasscode);
        if (res.authenticated && res.user) {
          setUser(res.user);
        }
      })
      .finally(() => setBooting(false));
  }, []);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth', {
        method: 'POST',
        body: JSON.stringify({ action: 'logout' }),
      });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setRequiresSetup(false);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Initializing PinPilot AI workspace...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        requiresSetup={requiresSetup}
        hasEnvPasscode={hasEnvPasscode}
        onAuthenticated={(u) => setUser(u)}
      />
    );
  }

  const navigate = (tab: string) => {
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => navigate('overview')}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            PinPilot AI
          </button>
        </div>

        <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {NAV_GROUPS.map((group) => (
            <div key={group.title}>
              <div className="px-2.5 text-xs font-medium text-slate-400 mb-1.5">
                {group.title}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-sm rounded-lg transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-rose-50 text-rose-800 font-semibold'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            active ? 'text-rose-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
            <div className="text-[11px] text-slate-500 truncate">{user.role}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            aria-label="Sign out"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-white h-full flex flex-col z-10 border-r border-slate-200">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span className="text-base font-bold text-slate-900">PinPilot AI</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-2 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-5">
              {NAV_GROUPS.map((group) => (
                <div key={group.title}>
                  <div className="px-2 text-xs font-medium text-slate-400 mb-1">
                    {group.title}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2.5 text-sm rounded-lg ${
                          active
                            ? 'bg-rose-50 text-rose-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <div className="p-4 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 truncate">{user.email}</span>
              <button
                type="button"
                onClick={handleLogout}
                className="text-xs font-medium text-rose-700"
              >
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb Left + 1 Primary Action Right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-400 hidden sm:inline">PinPilot AI</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {LABELS[activeTab] || 'Overview'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('workflows')}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Run Automation
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
            >
              {activeTab === 'overview' && <OverviewView onNavigate={navigate} />}
              {activeTab === 'workflows' && <WorkflowsView />}
              {activeTab === 'agents' && <AgentsView />}
              {activeTab === 'content' && <ContentStudioView />}
              {activeTab === 'pins' && <PinStudioView />}
              {activeTab === 'websites' && <WebsitesPinterestView />}
              {activeTab === 'analytics' && <AnalyticsView />}
              {activeTab === 'skills' && <SkillsPromptsView />}
              {activeTab === 'mcp' && <McpExtensionsView />}
              {activeTab === 'providers' && <ProvidersSettingsView />}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
