'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Lock } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { MyTasksView } from '@/components/MyTasksView';
import { NewTaskModal } from '@/components/NewTaskModal';
import { PortfolioDashboard } from '@/components/PortfolioDashboard';
import { PortfolioKanban } from '@/components/PortfolioKanban';
import { ProjectKanban } from '@/components/ProjectKanban';
import { RbacSecurityView } from '@/components/RbacSecurityView';
import { ResourcesView } from '@/components/ResourcesView';
import { RisksDecisionsView } from '@/components/RisksDecisionsView';
import { SettingsBillingView } from '@/components/SettingsBillingView';
import { ShortcutsModal } from '@/components/ShortcutsModal';
import { TaskDrawer } from '@/components/TaskDrawer';
import { TimelineView } from '@/components/TimelineView';
import { usePlanner } from '@/lib/store';
import type { ViewKey } from '@/lib/types';

const VALID_VIEWS = new Set<ViewKey>([
  'dashboard',
  'portfolio-kanban',
  'project-kanban',
  'cross-project',
  'my-tasks',
  'timeline',
  'risks',
  'resources',
  'rbac',
  'settings',
]);

function PlannerWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { state, currentUser, can, visibleProjects, authChecked, isAuthenticated, demoMode } = usePlanner();
  const canAccessRbac =
    can('org:manage_users', { orgId: state.organization.id }).allowed ||
    can('org:create_custom_role', { orgId: state.organization.id }).allowed ||
    can('audit:read', { orgId: state.organization.id }).allowed;
  const canAccessSettings = can('org:manage_settings', { orgId: state.organization.id }).allowed;

  const initialView = (searchParams.get('view') as ViewKey | null) ?? 'dashboard';
  const [activeView, setActiveView] = useState<ViewKey>(VALID_VIEWS.has(initialView) ? initialView : 'dashboard');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(searchParams.get('project') || 'proj-planner');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(searchParams.get('task') || null);
  const [globalSearch, setGlobalSearch] = useState(searchParams.get('q') || '');
  const [showNewTask, setShowNewTask] = useState(false);
  const [newTaskDefaults, setNewTaskDefaults] = useState<{ projectId?: string; columnId?: string }>({});
  const [showShortcuts, setShowShortcuts] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingG = useRef<number>(0);

  // Keep URL query params synced with active view, project, task, and search filter
  useEffect(() => {
    const params = new URLSearchParams();
    if (activeView !== 'dashboard') params.set('view', activeView);
    if (selectedProjectId && (activeView === 'project-kanban' || activeView === 'cross-project')) {
      params.set('project', selectedProjectId);
    }
    if (selectedTaskId) params.set('task', selectedTaskId);
    if (globalSearch.trim()) params.set('q', globalSearch.trim());
    const qs = params.toString();
    const target = qs ? `/?${qs}` : '/';
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [activeView, selectedProjectId, selectedTaskId, globalSearch]);

  // Redirect signed-out visitors to /login outside explicit demo mode
  useEffect(() => {
    if (authChecked && !isAuthenticated && !demoMode) {
      const current = `${window.location.pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(current || '/')}`);
    }
  }, [authChecked, isAuthenticated, demoMode, router]);

  // Global keyboard shortcuts (g+key navigation, / search, n new task, ? help, Esc close)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';

      if (e.key === 'Escape') {
        setSelectedTaskId(null);
        setShowNewTask(false);
        setShowShortcuts(false);
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcuts((s) => !s);
        return;
      }
      if (e.key === 'n') {
        e.preventDefault();
        setNewTaskDefaults({ projectId: selectedProjectId || visibleProjects[0]?.id });
        setShowNewTask(true);
        return;
      }
      if (e.key === 'g') {
        pendingG.current = Date.now();
        return;
      }
      if (Date.now() - pendingG.current < 900) {
        const map: Record<string, ViewKey> = {
          d: 'dashboard',
          p: 'portfolio-kanban',
          b: 'project-kanban',
          c: 'cross-project',
          m: 'my-tasks',
          t: 'timeline',
          r: 'risks',
          a: 'rbac',
          s: 'settings',
        };
        if (map[e.key]) {
          e.preventDefault();
          setActiveView(map[e.key]);
          pendingG.current = 0;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedProjectId, visibleProjects]);

  const handleOpenBoard = (projectId: string) => {
    setSelectedProjectId(projectId);
    setActiveView('project-kanban');
  };

  if (!authChecked || (!isAuthenticated && !demoMode)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-[var(--text-muted)] text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
        <span>{!authChecked ? 'Checking session…' : 'Redirecting to sign in…'}</span>
      </div>
    );
  }

  return (
    <AppShell
      activeView={activeView}
      onNavigate={setActiveView}
      globalSearch={globalSearch}
      onSearchChange={setGlobalSearch}
      searchInputRef={searchInputRef}
      onOpenNewTask={() => {
        setNewTaskDefaults({ projectId: selectedProjectId || visibleProjects[0]?.id });
        setShowNewTask(true);
      }}
      onOpenShortcuts={() => setShowShortcuts(true)}
    >
      {activeView === 'dashboard' && (
        <PortfolioDashboard globalSearch={globalSearch} onOpenBoard={handleOpenBoard} />
      )}
      {activeView === 'portfolio-kanban' && (
        <PortfolioKanban onOpenBoard={handleOpenBoard} />
      )}
      {activeView === 'project-kanban' && (
        <ProjectKanban
          mode="project"
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          onSelectTask={setSelectedTaskId}
          onNavigateView={setActiveView}
          onOpenNewTask={(projectId, columnId) => {
            setNewTaskDefaults({ projectId, columnId });
            setShowNewTask(true);
          }}
        />
      )}
      {activeView === 'cross-project' && (
        <ProjectKanban
          mode="cross-project"
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          onSelectTask={setSelectedTaskId}
          onNavigateView={setActiveView}
          onOpenNewTask={(projectId, columnId) => {
            setNewTaskDefaults({ projectId, columnId });
            setShowNewTask(true);
          }}
        />
      )}
      {activeView === 'my-tasks' && <MyTasksView onSelectTask={setSelectedTaskId} />}
      {activeView === 'timeline' && <TimelineView onSelectTask={setSelectedTaskId} />}
      {activeView === 'risks' && <RisksDecisionsView />}
      {activeView === 'resources' && <ResourcesView />}
      {activeView === 'rbac' &&
        (canAccessRbac ? (
          <RbacSecurityView />
        ) : (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
            <Lock className="w-7 h-7 mx-auto text-amber-500" />
            <h2 className="text-sm font-semibold">Access Restricted — Org Admin Only</h2>
            <p className="text-xs text-[var(--text-muted)]">
              RBAC management and audit logs are available strictly to Org Admins. Your current role is{' '}
              <strong className="font-mono">{currentUser.defaultRole}</strong>.
            </p>
          </div>
        ))}
      {activeView === 'settings' &&
        (canAccessSettings ? (
          <SettingsBillingView />
        ) : (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center space-y-2">
            <Lock className="w-7 h-7 mx-auto text-amber-500" />
            <h2 className="text-sm font-semibold">Access Restricted — Org Admin Only</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Workspace settings and integrations require Org Admin privileges.
            </p>
          </div>
        ))}

      <TaskDrawer taskId={selectedTaskId} onClose={() => setSelectedTaskId(null)} />
      <NewTaskModal
        open={showNewTask}
        defaultProjectId={newTaskDefaults.projectId}
        defaultColumnId={newTaskDefaults.columnId}
        onClose={() => setShowNewTask(false)}
      />
      <ShortcutsModal open={showShortcuts} onClose={() => setShowShortcuts(false)} />
    </AppShell>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-[var(--text-muted)] text-xs gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
          <span>Loading workspace…</span>
        </div>
      }
    >
      <PlannerWorkspace />
    </Suspense>
  );
}
