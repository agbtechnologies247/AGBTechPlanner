'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  CheckSquare,
  Download,
  FolderKanban,
  Keyboard,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { fetchAuthSession, logoutSession, type AuthSessionInfo } from '@/lib/apiClient';
import { downloadFile, toCSV } from '@/lib/format';
import { usePlanner } from '@/lib/store';
import type { ViewKey } from '@/lib/types';

const NAV_ITEMS: { key: ViewKey; label: string; icon: React.ComponentType<{ className?: string }>; badge?: string }[] = [
  { key: 'dashboard', label: 'Portfolio Overview', icon: LayoutDashboard },
  { key: 'portfolio-kanban', label: 'Portfolio Kanban', icon: Layers, badge: 'Tier 1' },
  { key: 'project-kanban', label: 'Project Boards', icon: FolderKanban, badge: 'Tier 2' },
  { key: 'cross-project', label: 'Cross-Project View', icon: FolderKanban },
  { key: 'my-tasks', label: 'My Tasks', icon: CheckSquare },
  { key: 'timeline', label: 'Timeline / Gantt', icon: CalendarDays },
  { key: 'risks', label: 'Risks & Decisions', icon: ShieldAlert },
  { key: 'resources', label: 'Resources', icon: Users },
  { key: 'rbac', label: 'RBAC & Audit', icon: Shield },
  { key: 'settings', label: 'Settings & Billing', icon: Settings },
];

export function AppShell({
  activeView,
  onNavigate,
  globalSearch,
  onSearchChange,
  searchInputRef,
  onOpenNewTask,
  onOpenShortcuts,
  children,
}: {
  activeView: ViewKey;
  onNavigate: (view: ViewKey) => void;
  globalSearch: string;
  onSearchChange: (q: string) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenNewTask: () => void;
  onOpenShortcuts: () => void;
  children: React.ReactNode;
}) {
  const {
    state,
    currentUser,
    backendOnline,
    syncState,
    syncDetail,
    demoMode,
    darkMode,
    toggleDarkMode,
    switchUser,
    resetDemoData,
    visibleProjects,
    visibleTasks,
    getProjectCompletion,
    can,
    toast,
    dismissToast,
    notify,
  } = usePlanner();

  const canExport = can('export:data', { orgId: state.organization.id }).allowed;
  const [authSession, setAuthSession] = useState<AuthSessionInfo | null>(null);

  useEffect(() => {
    fetchAuthSession().then(setAuthSession);
  }, []);

  const handleLogout = async () => {
    await logoutSession();
    setAuthSession(null);
    window.location.assign('/login?logged_out=1');
  };

  const handleExportCSV = () => {
    const headers = ['Code', 'Name', 'Status', 'Health', 'Priority', 'Stage', 'Start', 'Target', 'Budget_INR', 'Actual_INR', 'Pct_Complete', 'Tags'];
    const rows = visibleProjects.map((p) => [
      p.code,
      p.name,
      p.status,
      p.health,
      p.priority,
      p.portfolioStage,
      p.startDate,
      p.targetDate,
      p.budgetInr,
      p.actualSpendInr,
      getProjectCompletion(p.id),
      p.tags.join(';'),
    ]);
    downloadFile('agbtech-portfolio.csv', toCSV(headers, rows), 'text/csv;charset=utf-8;');
    notify('Exported visible portfolio to CSV', 'success');
  };

  const handleExportJSON = () => {
    downloadFile(
      'agbtech-portfolio.json',
      JSON.stringify({ projects: visibleProjects, tasks: visibleTasks, exportedAt: new Date().toISOString() }, null, 2),
      'application/json',
    );
    notify('Exported visible workspace to JSON', 'success');
  };

  return (
    <div className="min-h-screen flex bg-[var(--bg)] text-[var(--text)]">
      {/* Sidebar */}
      <aside className="w-[228px] shrink-0 border-r border-[var(--border)] bg-[var(--surface)] hidden md:flex flex-col">
        <div className="h-14 px-4 border-b border-[var(--border)] flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white font-bold text-xs flex items-center justify-center shadow-xs">
            AG
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-tight truncate">AGBTech Planner</div>
            <div className="text-[10px] text-[var(--text-muted)] truncate">Portfolio · Kanban · RBAC</div>
          </div>
        </div>

        <nav className="flex-1 p-2.5 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.key;
            // Hide org-only views slightly when Guest to show scoped UX
            const isLockedForGuest = currentUser.isGuest && ['resources', 'settings', 'portfolio-kanban'].includes(item.key);
            return (
              <button
                key={item.key}
                disabled={isLockedForGuest}
                onClick={() => onNavigate(item.key)}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-indigo-700 dark:text-indigo-300'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]'
                } ${isLockedForGuest ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge && (
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface-muted)] text-[var(--text-muted)]">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[var(--border)] space-y-2 text-[10px] text-[var(--text-muted)]">
          <div className="flex items-center justify-between">
            <span
              className="flex items-center gap-1.5"
              title={syncDetail ?? (syncState === 'synced' ? 'Last write saved to backend' : syncState)}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  syncState === 'error'
                    ? 'bg-rose-500'
                    : syncState === 'syncing'
                      ? 'bg-sky-500 animate-pulse'
                      : syncState === 'synced'
                        ? 'bg-emerald-500'
                        : backendOnline
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                }`}
              />
              {syncState === 'error'
                ? 'Sync Error'
                : syncState === 'syncing'
                  ? 'Saving…'
                  : syncState === 'synced'
                    ? 'Saved to API'
                    : backendOnline
                      ? 'API Connected'
                      : 'Offline / Local'}
            </span>
            <button onClick={resetDemoData} title="Reset Sample Data" className="hover:text-[var(--text)]">
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>
          <div className="truncate font-mono opacity-80">Tenant: {state.organization.slug}</div>
          {authSession?.authenticated && authSession.user ? (
            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text)] font-medium transition-colors"
            >
              <LogOut className="w-3 h-3" /> Sign out ({authSession.user.initials})
            </button>
          ) : (
            <Link
              href="/login"
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/5 hover:bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-medium transition-colors"
            >
              <LogIn className="w-3 h-3" /> Sign in with Google
            </Link>
          )}
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="h-14 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xs px-4 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              ref={searchInputRef}
              value={globalSearch}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search projects, tasks, tags... ( / )"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          <div className="flex items-center gap-2">
            {/* Live RBAC Role Switcher — strictly Demo Mode only */}
            {demoMode && (
              <div className="flex items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/5 px-2 py-1">
                <Shield className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <select
                  value={currentUser.id}
                  onChange={(e) => switchUser(e.target.value)}
                  title="Switch active user to test RBAC permissions & scope visibility live (demo mode)"
                  className="bg-transparent text-[11px] font-medium focus:outline-none cursor-pointer max-w-[165px]"
                >
                  {state.users.map((u) => (
                    <option key={u.id} value={u.id} className="bg-[var(--surface)] text-[var(--text)]">
                      {u.fullName.split(' ')[0]} · {u.defaultRole.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              onClick={onOpenNewTask}
              title="New Task (n)"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Plus className="w-3.5 h-3.5" /> Task
            </button>

            {canExport && (
              <div className="hidden lg:flex items-center rounded-md border border-[var(--border)] overflow-hidden">
                <button onClick={handleExportCSV} className="px-2 py-1.5 text-[11px] hover:bg-[var(--surface-muted)] flex items-center gap-1" title="Export CSV">
                  <Download className="w-3 h-3" /> CSV
                </button>
                <button onClick={handleExportJSON} className="px-2 py-1.5 text-[11px] border-l border-[var(--border)] hover:bg-[var(--surface-muted)]" title="Export JSON">
                  JSON
                </button>
              </div>
            )}

            <button onClick={onOpenShortcuts} title="Keyboard Shortcuts (?)" className="p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text-muted)]">
              <Keyboard className="w-3.5 h-3.5" />
            </button>
            <button onClick={toggleDarkMode} title="Toggle Theme" className="p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text-muted)]">
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </header>

        {/* Mobile quick nav */}
        <div className="md:hidden flex gap-1 overflow-x-auto px-3 py-2 border-b border-[var(--border)] bg-[var(--surface)]">
          {NAV_ITEMS.slice(0, 7).map((item) => (
            <button
              key={item.key}
              onClick={() => onNavigate(item.key)}
              className={`px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap ${
                activeView === item.key ? 'bg-indigo-600 text-white' : 'bg-[var(--surface-muted)] text-[var(--text-muted)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Workspace body */}
        <main className="flex-1 p-4 md:p-5 overflow-x-hidden max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border px-3.5 py-2.5 text-xs font-medium shadow-xl flex items-center gap-2 ${
            toast.tone === 'error'
              ? 'bg-rose-600 text-white border-rose-500'
              : toast.tone === 'warning'
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : toast.tone === 'success'
                  ? 'bg-emerald-600 text-white border-emerald-500'
                  : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          <span className="flex-1">{toast.message}</span>
          <button onClick={dismissToast} className="opacity-80 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
