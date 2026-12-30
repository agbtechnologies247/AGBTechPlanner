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
  Menu,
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

interface NavEntry {
  key: ViewKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
}

const NAV_GROUPS: { title: string; items: NavEntry[] }[] = [
  {
    title: 'Portfolio',
    items: [
      { key: 'dashboard', label: 'Overview', icon: LayoutDashboard },
      { key: 'portfolio-kanban', label: 'Portfolio Board', icon: Layers, badge: 'T1' },
    ],
  },
  {
    title: 'Work',
    items: [
      { key: 'project-kanban', label: 'Project Boards', icon: FolderKanban, badge: 'T2' },
      { key: 'cross-project', label: 'Swimlanes', icon: Layers },
      { key: 'my-tasks', label: 'My Tasks', icon: CheckSquare },
      { key: 'timeline', label: 'Timeline', icon: CalendarDays },
    ],
  },
  {
    title: 'Governance',
    items: [
      { key: 'risks', label: 'Risks & Decisions', icon: ShieldAlert },
      { key: 'resources', label: 'Resources', icon: Users },
      { key: 'rbac', label: 'RBAC & Audit', icon: Shield },
    ],
  },
  {
    title: 'Admin',
    items: [{ key: 'settings', label: 'Settings', icon: Settings }],
  },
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
  const canAccessRbac =
    can('org:manage_users', { orgId: state.organization.id }).allowed ||
    can('org:create_custom_role', { orgId: state.organization.id }).allowed ||
    can('audit:read', { orgId: state.organization.id }).allowed;
  const canAccessSettings = can('org:manage_settings', { orgId: state.organization.id }).allowed;
  const [authSession, setAuthSession] = useState<AuthSessionInfo | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    fetchAuthSession().then(setAuthSession);
  }, []);

  const handleLogout = async () => {
    await logoutSession();
    try {
      localStorage.removeItem('agbtech_planner_state_v1');
    } catch {
      // ignore storage errors
    }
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

  const syncDotClass =
    syncState === 'error'
      ? 'bg-rose-500'
      : syncState === 'syncing'
        ? 'bg-sky-500 animate-pulse'
        : syncState === 'synced' || backendOnline
          ? 'bg-emerald-500'
          : 'bg-amber-500';

  const syncLabel =
    syncState === 'error'
      ? 'Sync Error'
      : syncState === 'syncing'
        ? 'Saving…'
        : syncState === 'synced'
          ? 'Saved to API'
          : backendOnline
            ? 'API Ready'
            : 'Offline';

  const renderNavGroups = (onPick?: () => void) => (
    <div className="space-y-3">
      {NAV_GROUPS.map((group) => {
        const visibleItems = group.items.filter((item) => {
          if (item.key === 'rbac') return canAccessRbac;
          if (item.key === 'settings') return canAccessSettings;
          return true;
        });
        if (visibleItems.length === 0) return null;
        return (
        <div key={group.title}>
          <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {group.title}
          </div>
          <div className="space-y-0.5">
            {visibleItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.key;
              const isLockedForGuest =
                currentUser.isGuest && ['resources', 'portfolio-kanban'].includes(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={isLockedForGuest}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => {
                    onNavigate(item.key);
                    onPick?.();
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-indigo-700 dark:text-indigo-300'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]'
                  } ${isLockedForGuest ? 'opacity-45 cursor-not-allowed' : ''}`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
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
          </div>
        </div>
        );
      })}
    </div>
  );

  const sidebarFooter = (
    <div className="p-2.5 border-t border-[var(--border)] bg-[var(--surface)] space-y-2 text-[11px] text-[var(--text-muted)] shrink-0">
      <div className="flex items-center justify-between px-0.5">
        <span className="flex items-center gap-1.5 font-medium" title={syncDetail ?? syncLabel}>
          <span className={`w-2 h-2 rounded-full ${syncDotClass}`} />
          {syncLabel}
        </span>
        {demoMode && (
          <button
            type="button"
            onClick={resetDemoData}
            aria-label="Reset sample demo data"
            title="Reset Sample Data"
            className="p-1 rounded hover:bg-[var(--surface-muted)] hover:text-[var(--text)]"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        )}
      </div>
      {authSession?.authenticated && authSession.user ? (
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text)] text-[11px] font-medium transition-colors"
        >
          <LogOut className="w-3 h-3" /> Sign out ({authSession.user.initials})
        </button>
      ) : (
        <Link
          href="/login"
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/5 hover:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium transition-colors"
        >
          <LogIn className="w-3 h-3" /> Sign in
        </Link>
      )}
    </div>
  );

  return (
    <div className="h-screen flex overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop Sidebar — sticky height so sync status & sign-in are ALWAYS visible without scrolling */}
      <aside className="w-[216px] shrink-0 border-r border-[var(--border)] bg-[var(--surface)] hidden md:flex flex-col h-screen">
        <div className="h-12 px-3.5 border-b border-[var(--border)] flex items-center gap-2 shrink-0">
          <div className="w-6 h-6 rounded-md bg-indigo-600 text-white font-bold text-[10px] flex items-center justify-center">
            AG
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-tight truncate">AGBTech Planner</div>
          </div>
        </div>

        <nav aria-label="Primary Navigation" className="flex-1 p-2 overflow-y-auto">
          {renderNavGroups()}
        </nav>

        {sidebarFooter}
      </aside>

      {/* Mobile Drawer Navigation (< 768px) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 md:hidden flex"
          onClick={() => setMobileMenuOpen(false)}
          role="presentation"
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Mobile Navigation"
            onClick={(e) => e.stopPropagation()}
            className="w-64 h-full bg-[var(--surface)] border-r border-[var(--border)] flex flex-col"
          >
            <div className="h-12 px-3.5 border-b border-[var(--border)] flex items-center justify-between">
              <span className="text-xs font-bold">AGBTech Planner</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 rounded hover:bg-[var(--surface-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-2 overflow-y-auto">{renderNavGroups(() => setMobileMenuOpen(false))}</nav>
            {sidebarFooter}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Compact Top Bar */}
        <header className="h-12 border-b border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-xs px-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 flex-1 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="relative flex-1 max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                aria-label="Global search"
                value={globalSearch}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search… ( / )"
                className="w-full pl-8 pr-2.5 py-1 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {demoMode && (
              <div className="hidden sm:flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/5 px-2 py-0.5">
                <Shield className="w-3 h-3 text-indigo-500 shrink-0" />
                <select
                  aria-label="Demo role switcher"
                  value={currentUser.id}
                  onChange={(e) => switchUser(e.target.value)}
                  className="bg-transparent text-[11px] font-medium focus:outline-none cursor-pointer max-w-[140px]"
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
              type="button"
              onClick={onOpenNewTask}
              aria-label="Create new task"
              title="New Task (n)"
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
            >
              <Plus className="w-3.5 h-3.5" /> Task
            </button>

            {canExport && (
              <div className="hidden lg:flex items-center rounded-md border border-[var(--border)] overflow-hidden">
                <button
                  type="button"
                  onClick={handleExportCSV}
                  aria-label="Export CSV"
                  className="px-2 py-1 text-[11px] hover:bg-[var(--surface-muted)] flex items-center gap-1"
                >
                  <Download className="w-3 h-3" /> CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportJSON}
                  aria-label="Export JSON"
                  className="px-2 py-1 text-[11px] border-l border-[var(--border)] hover:bg-[var(--surface-muted)]"
                >
                  JSON
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onOpenShortcuts}
              aria-label="Open keyboard shortcuts"
              title="Keyboard Shortcuts (?)"
              className="p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title="Toggle Theme"
              className="p-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Body */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-3 md:p-4 max-w-[1680px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Accessible Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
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
          <button type="button" aria-label="Dismiss notification" onClick={dismissToast} className="opacity-80 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
