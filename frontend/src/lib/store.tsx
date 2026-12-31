'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  API_BASE,
  apiRequest,
  checkBackendHealth,
  fetchAuthSession,
  subscribeSyncState,
  syncMoveTask,
  type SyncState,
} from './apiClient';
import { simpleHash } from './format';
import { initialRank, rankBetween } from './lexorank';
import { evaluatePermission, SYSTEM_ROLES, type PolicyDecision, type ScopeChain } from './rbac';
import { INITIAL_STATE } from './seedData';
import type {
  Action,
  AuditLogEntry,
  BoardColumn,
  GuestShare,
  PlannerState,
  PolicyOverride,
  PortfolioStage,
  Priority,
  Project,
  ProjectStatus,
  ResourceProfile,
  RiskDecision,
  RoleBinding,
  RoleDefinition,
  ScopeType,
  Task,
  User,
  WebhookConfig,
} from './types';

const STORAGE_KEY = 'agbtech_planner_state_v1';

interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

interface PlannerContextValue {
  state: PlannerState;
  currentUser: User;
  backendOnline: boolean;
  syncState: SyncState;
  syncDetail: string | null;
  authChecked: boolean;
  isAuthenticated: boolean;
  demoMode: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  toast: ToastMessage | null;
  notify: (message: string, tone?: ToastMessage['tone']) => void;
  dismissToast: () => void;
  can: (
    action: Action,
    scopeChain: ScopeChain,
    extra?: { resourceAuthorId?: string | null; resourceAssigneeId?: string | null },
  ) => PolicyDecision;
  visibleProjects: Project[];
  visibleTasks: Task[];
  visibleUsers: User[];
  visibleRisks: RiskDecision[];
  getProjectCompletion: (projectId: string) => number;
  switchUser: (userId: string) => void;
  resetDemoData: () => void;
  refreshFromBackend: () => Promise<void>;
  // Project actions
  createProject: (input: {
    portfolioId: string;
    code: string;
    name: string;
    description: string;
    ownerId: string;
    priority: Priority;
    startDate: string;
    targetDate: string;
    budgetInr: number;
    tags: string[];
  }) => boolean;
  updateProjectStatus: (projectId: string, status: ProjectStatus) => void;
  moveProjectStage: (projectId: string, stage: PortfolioStage) => boolean;
  approveProjectGate: (projectId: string) => boolean;
  toggleArchiveProject: (projectId: string) => boolean;
  deleteProject: (projectId: string) => boolean;
  // Portfolio actions
  createPortfolio: (code: string, name: string, description: string, budgetInr: number) => boolean;
  deletePortfolio: (portfolioId: string) => boolean;
  // Board & Task actions
  addColumn: (boardId: string, name: string, wipLimit: number | null, isReviewGate: boolean) => boolean;
  updateColumn: (boardId: string, columnId: string, patch: Partial<Pick<BoardColumn, 'name' | 'wipLimit' | 'policyNote' | 'isReviewGate'>>) => boolean;
  deleteColumn: (boardId: string, columnId: string) => boolean;
  createTask: (input: {
    projectId: string;
    columnId?: string;
    title: string;
    description: string;
    assigneeId: string | null;
    priority: Priority;
    dueDate: string;
    labels: string[];
    estimateHours: number;
  }) => boolean;
  updateTask: (taskId: string, patch: Partial<Task>) => boolean;
  moveTask: (taskId: string, targetColumnId: string, prevRank?: string | null, nextRank?: string | null) => boolean;
  deleteTask: (taskId: string) => boolean;
  addTaskDependency: (taskId: string, blockedByTaskId: string) => boolean;
  removeTaskDependency: (taskId: string, blockedByTaskId: string) => boolean;
  addTaskAttachment: (taskId: string, name: string, url: string) => boolean;
  addComment: (taskId: string, body: string) => boolean;
  reviewTask: (taskId: string, decision: 'approve' | 'reject', note: string) => boolean;
  // Risks, Resources, RBAC, Settings
  createRisk: (input: Omit<RiskDecision, 'id' | 'createdAt'>) => boolean;
  updateRiskStatus: (riskId: string, status: RiskDecision['status']) => boolean;
  deleteRisk: (riskId: string) => boolean;
  updateResource: (userId: string, patch: Partial<ResourceProfile>) => boolean;
  addResource: (userId: string, weeklyCapacityHours: number, allocatedHours: number, skills: string[]) => boolean;
  deleteResource: (userId: string) => boolean;
  getAllRoles: () => RoleDefinition[];
  toggleRolePermission: (roleKey: string, action: Action) => boolean;
  applyRolePermissionChanges: (changes: { roleKey: string; action: Action; grant: boolean }[]) => boolean;
  createCustomRole: (name: string, description: string, permissions: Action[]) => boolean;
  setUserRole: (userId: string, roleKey: string) => boolean;
  addUser: (fullName: string, email: string, roleKey: string, department: string) => boolean;
  deleteUser: (userId: string) => boolean;
  addRoleBinding: (userId: string, roleKey: string, scopeType: ScopeType, scopeId: string) => boolean;
  removeRoleBinding: (id: string) => boolean;
  addPolicyOverride: (input: Omit<PolicyOverride, 'id' | 'createdBy' | 'createdAt'>) => boolean;
  removePolicyOverride: (id: string) => boolean;
  addGuestShare: (input: Omit<GuestShare, 'id' | 'sharedBy' | 'createdAt'>) => boolean;
  removeGuestShare: (id: string) => boolean;
  addWebhook: (name: string, targetUrl: string, events: string[]) => boolean;
  toggleSso: () => boolean;
}

const PlannerContext = createContext<PlannerContextValue | null>(null);

function appendAudit(
  state: PlannerState,
  actor: User,
  action: string,
  scopeType: ScopeType | 'system',
  scopeId: string,
  summary: string,
): AuditLogEntry[] {
  const prevHash = state.auditLogs[0]?.entryHash ?? 'GENESIS';
  const createdAt = new Date().toISOString();
  const entryHash = simpleHash(`${prevHash}|${actor.id}|${action}|${scopeId}|${summary}|${createdAt}`);
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 999)}`,
    actorId: actor.id,
    actorRole: actor.defaultRole,
    action,
    scopeType,
    scopeId,
    summary,
    prevHash,
    entryHash,
    createdAt,
  };
  return [entry, ...state.auditLogs].slice(0, 200);
}

export function PlannerProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<PlannerState>(INITIAL_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncDetail, setSyncDetail] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [demoMode, setDemoMode] = useState(process.env.NEXT_PUBLIC_DEMO_MODE === 'true');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => subscribeSyncState((s, d) => {
    setSyncState(s);
    setSyncDetail(d ?? null);
  }), []);

  // Load workspace from backend API (source of truth) when authenticated or in demo mode
  const refreshFromBackend = async () => {
    const res = await apiRequest<Partial<PlannerState> & { currentUser?: User; roles?: RoleDefinition[] }>('/workspace', {
      isWrite: false,
    });
    if (!res.ok || !res.data) return;
    const ws = res.data;
    setBackendOnline(true);
    setSyncState('synced');
    setState((prev) => {
      const serverRoles = Array.isArray(ws.roles) && ws.roles.length > 0 ? ws.roles : null;
      const nextCustomRoles = serverRoles ? serverRoles.filter((r) => !r.isSystem) : prev.customRoles;
      const nextRoleOverrides: Record<string, Action[]> = serverRoles
        ? Object.fromEntries(serverRoles.map((r) => [r.key, [...r.permissions]]))
        : (prev.rolePermissionOverrides ?? {});

      return {
        ...prev,
        organization: ws.organization ?? prev.organization,
        currentUserId: ws.currentUser?.id ?? prev.currentUserId,
        users: (ws.users ?? prev.users).map((u) => ({
          ...u,
          avatarColor: u.avatarColor || 'bg-indigo-600',
        })),
        portfolios: ws.portfolios ?? prev.portfolios,
        projects: ws.projects ?? prev.projects,
        milestones: ws.milestones ?? prev.milestones,
        boards: ws.boards ?? prev.boards,
        tasks: (ws.tasks ?? prev.tasks).map((t) => ({
          ...t,
          activity: t.activity ?? [],
        })),
        risks: ws.risks ?? prev.risks,
        resources: ws.resources ?? prev.resources,
        customRoles: nextCustomRoles,
        rolePermissionOverrides: nextRoleOverrides,
        roleBindings: ws.roleBindings ?? prev.roleBindings,
        policyOverrides: ws.policyOverrides ?? prev.policyOverrides,
        guestShares: ws.guestShares ?? prev.guestShares,
        auditLogs: ws.auditLogs ?? prev.auditLogs,
        subscription: ws.subscription ?? prev.subscription,
        webhooks: ws.webhooks ?? prev.webhooks,
      };
    });
    queryClient.setQueryData(['workspace'], ws);
  };

  // Persist any state mutation to the real backend API (PostgreSQL) with rollback on error
  const syncBackend = (
    path: string,
    options: { method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'; body?: unknown },
    rollbackState: PlannerState,
    opts?: { refresh?: boolean; label?: string },
  ) => {
    if (!isAuthenticated || demoMode) return;
    apiRequest(path, options).then((res) => {
      if (!res.ok) {
        setState(rollbackState);
        notify(res.error || `Failed to save ${opts?.label ?? 'changes'} — reverted.`, 'error');
        return;
      }
      if (opts?.refresh !== false) {
        refreshFromBackend();
      }
    });
  };

  // Connect live SSE stream for cross-browser real-time updates
  useEffect(() => {
    if (!isAuthenticated || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${API_BASE}/events/stream`, { withCredentials: true });
    const onDomainEvent = () => {
      refreshFromBackend();
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    };
    const events = [
      'card.moved',
      'wip.exceeded',
      'portfolio.health_changed',
      'task.created',
      'task.updated',
      'task.reviewed',
      'project.created',
      'project.gate_approved',
      'risk.created',
      'rbac.changed',
    ];
    events.forEach((ev) => es.addEventListener(ev, onDomainEvent));
    es.onerror = () => {
      setSyncState('offline');
    };
    return () => {
      events.forEach((ev) => es.removeEventListener(ev, onDomainEvent));
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, queryClient]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as PlannerState;
        if (!parsed.rolePermissionOverrides) parsed.rolePermissionOverrides = {};
        setState(parsed);
      }
      const savedTheme = localStorage.getItem('agbtech_planner_theme');
      if (savedTheme === 'dark') {
        setDarkMode(true);
        document.documentElement.classList.add('dark');
      }
    } catch {
      // ignore corrupted local storage
    }
    setHydrated(true);
    checkBackendHealth().then(setBackendOnline);

    // Sync real authenticated Google session user (super admin flag comes from backend)
    fetchAuthSession()
      .then((sess) => {
        if (sess?.demoMode === true) {
          setDemoMode(true);
        } else if (sess) {
          setDemoMode(false);
        }
        if (!sess?.authenticated || !sess.user) {
          setIsAuthenticated(false);
          if (sess?.demoMode === true) {
            try {
              localStorage.removeItem(STORAGE_KEY);
            } catch {
              // ignore storage errors
            }
            // Load live workspace from backend in explicit DEMO_MODE
            void refreshFromBackend();
          }
          return;
        }
        try {
          if (sess.demoMode !== true) {
            localStorage.removeItem(STORAGE_KEY);
          }
        } catch {
          // ignore storage errors
        }
        setIsAuthenticated(true);
        const gUser = sess.user;
        const emailLower = gUser.email.toLowerCase();
        const isSuper = Boolean(gUser.isSuperAdmin);
        setState((prev) => {
          const existing = prev.users.find((u) => u.email.toLowerCase() === emailLower);
          if (existing) {
            const nextRole = isSuper ? 'org_admin' : gUser.defaultRole || existing.defaultRole;
            return {
              ...prev,
              currentUserId: existing.id,
              users: prev.users.map((u) =>
                u.id === existing.id
                  ? {
                      ...u,
                      defaultRole: nextRole,
                      isSuperAdmin: isSuper,
                      isGuest: isSuper ? false : Boolean(gUser.isGuest ?? u.isGuest),
                    }
                  : u,
              ),
            };
          }
          const newId = gUser.id || `user-g-${Date.now()}`;
          const created: User = {
            id: newId,
            organizationId: prev.organization.id,
            email: emailLower,
            fullName: gUser.fullName,
            initials: gUser.initials || emailLower.slice(0, 2).toUpperCase(),
            title: isSuper ? 'Super Admin · Org Admin' : 'Guest (Pending Role Assignment)',
            department: isSuper ? 'Executive' : 'External / New',
            isGuest: !isSuper,
            isSuperAdmin: isSuper,
            defaultRole: isSuper ? 'org_admin' : 'guest',
            avatarColor: isSuper ? 'bg-indigo-700' : 'bg-rose-600',
          };
          return {
            ...prev,
            currentUserId: newId,
            users: [...prev.users, created],
            roleBindings: isSuper
              ? [
                  {
                    id: `rb-super-${Date.now()}`,
                    userId: newId,
                    roleKey: 'org_admin',
                    scopeType: 'org',
                    scopeId: prev.organization.id,
                    grantedBy: 'system',
                    createdAt: new Date().toISOString(),
                  },
                  ...prev.roleBindings,
                ]
              : prev.roleBindings,
          };
        });
        // Fetch live backend workspace truth (overwrites sample state)
        refreshFromBackend();
      })
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    // In authenticated live mode, backend is source of truth — keep localStorage for theme/prefs only!
    if (isAuthenticated && !demoMode) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state, hydrated, isAuthenticated, demoMode]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = (message: string, tone: ToastMessage['tone'] = 'info') => {
    setToast({ id: String(Date.now()), message, tone });
  };

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      localStorage.setItem('agbtech_planner_theme', next ? 'dark' : 'light');
      return next;
    });
  };

  const currentUser = useMemo(
    () => state.users.find((u) => u.id === state.currentUserId) ?? state.users[0],
    [state.users, state.currentUserId],
  );

  const getAllRoles = (): RoleDefinition[] => {
    const overrides = state.rolePermissionOverrides ?? {};
    return [...SYSTEM_ROLES, ...state.customRoles].map((r) =>
      overrides[r.key] ? { ...r, permissions: [...overrides[r.key]] } : r,
    );
  };

  const can = (
    action: Action,
    scopeChain: ScopeChain,
    extra?: { resourceAuthorId?: string | null; resourceAssigneeId?: string | null },
  ): PolicyDecision =>
    evaluatePermission({
      userId: currentUser.id,
      isGuest: currentUser.isGuest,
      action,
      scopeChain,
      roleBindings: state.roleBindings,
      policyOverrides: state.policyOverrides,
      guestShares: state.guestShares,
      customRoles: getAllRoles(),
      resourceAuthorId: extra?.resourceAuthorId,
      resourceAssigneeId: extra?.resourceAssigneeId,
    });

  const visibleProjects = useMemo(
    () =>
      state.projects.filter(
        (p) =>
          can('project:read', {
            orgId: p.organizationId,
            portfolioId: p.portfolioId,
            projectId: p.id,
          }).allowed,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.projects, state.roleBindings, state.policyOverrides, state.guestShares, state.customRoles, state.rolePermissionOverrides, currentUser],
  );

  const visibleProjectIds = useMemo(() => new Set(visibleProjects.map((p) => p.id)), [visibleProjects]);

  const visibleTasks = useMemo(
    () =>
      state.tasks.filter((t) => {
        if (currentUser.isGuest) {
          const p = state.projects.find((pr) => pr.id === t.projectId);
          return can('task:read', {
            orgId: t.organizationId,
            portfolioId: p?.portfolioId,
            projectId: t.projectId,
            boardId: t.boardId,
            taskId: t.id,
          }).allowed;
        }
        return visibleProjectIds.has(t.projectId);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.tasks, state.projects, visibleProjectIds, currentUser, state.guestShares],
  );

  const visibleUsers = useMemo(() => {
    const canDir = can('org:read_directory', { orgId: state.organization.id }).allowed;
    return canDir ? state.users : [currentUser];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.users, currentUser, state.organization.id, state.roleBindings, state.policyOverrides]);

  const visibleRisks = useMemo(
    () => state.risks.filter((r) => visibleProjectIds.has(r.projectId)),
    [state.risks, visibleProjectIds],
  );

  const getProjectCompletion = (projectId: string) => {
    const projectTasks = state.tasks.filter((t) => t.projectId === projectId);
    if (!projectTasks.length) return 0;
    const board = state.boards.find((b) => b.projectId === projectId);
    const doneColIds = new Set(board?.columns.filter((c) => c.isDoneColumn).map((c) => c.id) ?? []);
    const score = projectTasks.reduce((acc, t) => {
      if (doneColIds.has(t.columnId)) return acc + 1;
      if (t.subtasks.length > 0) {
        return acc + t.subtasks.filter((s) => s.isDone).length / t.subtasks.length * 0.85;
      }
      return acc + 0.15;
    }, 0);
    return Math.round((score / projectTasks.length) * 100);
  };

  const switchUser = (userId: string) => {
    if (!demoMode) {
      notify('Role switching is disabled outside demo mode.', 'error');
      return;
    }
    const next = state.users.find((u) => u.id === userId);
    if (!next) return;
    setState((prev) => ({ ...prev, currentUserId: userId }));
    notify(`Switched session to ${next.fullName} (${next.defaultRole.replace('_', ' ')})`, 'info');
  };

  const resetDemoData = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(INITIAL_STATE);
    notify('Sample portfolio data reset to defaults.', 'success');
  };

  const createProject: PlannerContextValue['createProject'] = (input) => {
    const d = can('portfolio:create_project', { orgId: state.organization.id, portfolioId: input.portfolioId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const projectId = `proj-${Date.now().toString(36)}`;
    const boardId = `board-${projectId}`;
    const newProject: Project = {
      id: projectId,
      organizationId: state.organization.id,
      portfolioId: input.portfolioId,
      code: input.code.toUpperCase(),
      name: input.name,
      description: input.description,
      ownerId: input.ownerId,
      status: 'on_track',
      health: 'green',
      priority: input.priority,
      portfolioStage: 'intake',
      portfolioRank: initialRank(state.projects.length),
      startDate: input.startDate,
      targetDate: input.targetDate,
      budgetInr: input.budgetInr,
      actualSpendInr: 0,
      tags: input.tags,
      isArchived: false,
      createdBy: currentUser.id,
      gateApprovedBy: null,
      gateApprovedAt: null,
      version: 1,
    };
    const newBoard = {
      id: boardId,
      portfolioId: input.portfolioId,
      projectId,
      name: `${input.name} Board`,
      columns: [
        { id: `${boardId}-backlog`, boardId, key: 'backlog', name: 'Backlog', position: 0, wipLimit: null, isReviewGate: false, isDoneColumn: false, policyNote: 'Refined intake.', color: 'slate' },
        { id: `${boardId}-todo`, boardId, key: 'todo', name: 'To Do', position: 1, wipLimit: 8, isReviewGate: false, isDoneColumn: false, policyNote: 'Ready to pull.', color: 'sky' },
        { id: `${boardId}-in_progress`, boardId, key: 'in_progress', name: 'In Progress', position: 2, wipLimit: 3, isReviewGate: false, isDoneColumn: false, policyNote: 'Active work.', color: 'indigo' },
        { id: `${boardId}-in_review`, boardId, key: 'in_review', name: 'In Review', position: 3, wipLimit: 2, isReviewGate: true, isDoneColumn: false, policyNote: 'Peer review required (SoD).', color: 'amber' },
        { id: `${boardId}-blocked`, boardId, key: 'blocked', name: 'Blocked', position: 4, wipLimit: 2, isReviewGate: false, isDoneColumn: false, policyNote: 'Escalation required.', color: 'rose' },
        { id: `${boardId}-done`, boardId, key: 'done', name: 'Done', position: 5, wipLimit: null, isReviewGate: false, isDoneColumn: true, policyNote: 'Completed.', color: 'emerald' },
      ],
    };
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      projects: [...prev.projects, newProject],
      boards: [...prev.boards, newBoard],
      auditLogs: appendAudit(prev, currentUser, 'project.created', 'project', projectId, `Created project ${newProject.code} (${newProject.name}).`),
    }));
    syncBackend(
      '/projects',
      {
        method: 'POST',
        body: {
          portfolioId: input.portfolioId,
          code: input.code,
          name: input.name,
          description: input.description,
          ownerId: input.ownerId,
          priority: input.priority,
          startDate: input.startDate,
          targetDate: input.targetDate,
          budgetInr: input.budgetInr,
          tags: input.tags,
        },
      },
      snapshot,
      { label: 'project creation' },
    );
    notify(`Created project ${newProject.code}`, 'success');
    return true;
  };

  const updateProjectStatus = (projectId: string, status: ProjectStatus) => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return;
    const d = can('project:manage', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return;
    }
    const snapshot = state;
    const health = status === 'off_track' ? 'red' : status === 'at_risk' || status === 'on_hold' ? 'amber' : 'green';
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, status, health, version: p.version + 1 } : p)),
      auditLogs: appendAudit(prev, currentUser, 'portfolio.health_changed', 'project', projectId, `Changed ${project.code} status to ${status}.`),
    }));
    syncBackend(`/projects/${projectId}/status`, { method: 'POST', body: { status } }, snapshot, { label: 'project status' });
  };

  const moveProjectStage = (projectId: string, stage: PortfolioStage) => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    if (stage === 'active_delivery' && project.portfolioStage === 'commitment_gate') {
      return approveProjectGate(projectId);
    }
    const d = can('portfolio:create_project', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, portfolioStage: stage, version: p.version + 1 } : p)),
      auditLogs: appendAudit(prev, currentUser, 'portfolio.stage_changed', 'project', projectId, `Moved ${project.code} to ${stage.replace('_', ' ')}.`),
    }));
    syncBackend(`/projects/${projectId}/stage`, { method: 'POST', body: { stage } }, snapshot, { label: 'project stage' });
    notify(`Moved ${project.code} → ${stage.replace('_', ' ')}`, 'success');
    return true;
  };

  const approveProjectGate = (projectId: string) => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const d = can(
      'portfolio:approve_gate',
      { orgId: project.organizationId, portfolioId: project.portfolioId, projectId },
      { resourceAuthorId: project.createdBy, resourceAssigneeId: project.ownerId },
    );
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? { ...p, portfolioStage: 'active_delivery', gateApprovedBy: currentUser.id, gateApprovedAt: new Date().toISOString(), version: p.version + 1 }
          : p,
      ),
      auditLogs: appendAudit(prev, currentUser, 'project.gate_approved', 'project', projectId, `Approved commitment gate for ${project.code}.`),
    }));
    syncBackend(`/projects/${projectId}/approve-gate`, { method: 'POST' }, snapshot, { label: 'gate approval' });
    notify(`Commitment gate approved for ${project.code}`, 'success');
    return true;
  };

  const toggleArchiveProject = (projectId: string) => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const d = can('portfolio:archive_project', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, isArchived: !p.isArchived } : p)),
      auditLogs: appendAudit(prev, currentUser, project.isArchived ? 'project.restored' : 'project.archived', 'project', projectId, `${project.isArchived ? 'Restored' : 'Archived'} ${project.code}.`),
    }));
    syncBackend(`/projects/${projectId}/archive`, { method: 'POST' }, snapshot, { label: 'archive toggle' });
    return true;
  };

  const deleteProject = (projectId: string) => {
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return false;
    const d = can('project:delete', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== projectId),
      boards: prev.boards.filter((b) => b.projectId !== projectId),
      tasks: prev.tasks.filter((t) => t.projectId !== projectId),
      milestones: prev.milestones.filter((m) => m.projectId !== projectId),
      risks: prev.risks.filter((r) => r.projectId !== projectId),
      roleBindings: prev.roleBindings.filter((rb) => !(rb.scopeType === 'project' && rb.scopeId === projectId)),
      auditLogs: appendAudit(prev, currentUser, 'project.deleted', 'project', projectId, `Deleted project ${project.code} (${project.name}) and child items.`),
    }));
    syncBackend(`/projects/${projectId}`, { method: 'DELETE' }, snapshot, { label: 'project deletion' });
    notify(`Deleted project ${project.code}`, 'success');
    return true;
  };

  const createPortfolio = (code: string, name: string, description: string, budgetInr: number) => {
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const id = `pf-${Date.now().toString(36)}`;
    setState((prev) => ({
      ...prev,
      portfolios: [...prev.portfolios, { id, code: code.toUpperCase(), name, description, managerId: currentUser.id, budgetInr }],
      auditLogs: appendAudit(prev, currentUser, 'portfolio.created', 'portfolio', id, `Created portfolio ${code.toUpperCase()} (${name}).`),
    }));
    syncBackend('/portfolios', { method: 'POST', body: { code, name, description, budgetInr } }, snapshot, { label: 'portfolio creation' });
    notify(`Created portfolio ${code.toUpperCase()}`, 'success');
    return true;
  };

  const deletePortfolio = (portfolioId: string) => {
    const pf = state.portfolios.find((p) => p.id === portfolioId);
    if (!pf) return false;
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const childIds = new Set(state.projects.filter((p) => p.portfolioId === portfolioId).map((p) => p.id));
    setState((prev) => ({
      ...prev,
      portfolios: prev.portfolios.filter((p) => p.id !== portfolioId),
      projects: prev.projects.filter((p) => p.portfolioId !== portfolioId),
      boards: prev.boards.filter((b) => !childIds.has(b.projectId)),
      tasks: prev.tasks.filter((t) => !childIds.has(t.projectId)),
      milestones: prev.milestones.filter((m) => !childIds.has(m.projectId)),
      risks: prev.risks.filter((r) => !childIds.has(r.projectId)),
      auditLogs: appendAudit(prev, currentUser, 'portfolio.deleted', 'portfolio', portfolioId, `Deleted portfolio ${pf.code} (${pf.name}).`),
    }));
    syncBackend(`/portfolios/${portfolioId}`, { method: 'DELETE' }, snapshot, { label: 'portfolio deletion' });
    notify(`Deleted portfolio ${pf.code}`, 'success');
    return true;
  };

  const addColumn = (boardId: string, name: string, wipLimit: number | null, isReviewGate: boolean) => {
    const board = state.boards.find((b) => b.id === boardId);
    if (!board) return false;
    const d = can('board:configure', { orgId: state.organization.id, portfolioId: board.portfolioId, projectId: board.projectId, boardId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const newCol: BoardColumn = {
      id: `${boardId}-${key}-${Date.now().toString(36)}`,
      boardId,
      key,
      name,
      position: board.columns.length,
      wipLimit,
      isReviewGate,
      isDoneColumn: false,
      policyNote: isReviewGate ? 'Requires independent reviewer sign-off.' : 'Custom workflow stage.',
      color: isReviewGate ? 'amber' : 'indigo',
    };
    setState((prev) => ({
      ...prev,
      boards: prev.boards.map((b) => (b.id === boardId ? { ...b, columns: [...b.columns, newCol] } : b)),
      auditLogs: appendAudit(prev, currentUser, 'board.column.added', 'board', boardId, `Added column "${name}"${wipLimit ? ` (WIP ${wipLimit})` : ''}.`),
    }));
    syncBackend(`/boards/${boardId}/columns`, { method: 'POST', body: { name, wipLimit, isReviewGate } }, snapshot, { label: 'column creation' });
    notify(`Added column "${name}"`, 'success');
    return true;
  };

  const updateColumn: PlannerContextValue['updateColumn'] = (boardId, columnId, patch) => {
    const board = state.boards.find((b) => b.id === boardId);
    if (!board) return false;
    const d = can('board:configure', { orgId: state.organization.id, portfolioId: board.portfolioId, projectId: board.projectId, boardId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      boards: prev.boards.map((b) =>
        b.id === boardId
          ? { ...b, columns: b.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c)) }
          : b,
      ),
      auditLogs: appendAudit(prev, currentUser, 'board.column.updated', 'board', boardId, `Updated column settings on ${board.name}.`),
    }));
    syncBackend(`/boards/${boardId}/columns/${columnId}`, { method: 'PATCH', body: patch }, snapshot, { label: 'column update' });
    return true;
  };

  const deleteColumn = (boardId: string, columnId: string) => {
    const board = state.boards.find((b) => b.id === boardId);
    if (!board) return false;
    const d = can('board:configure', { orgId: state.organization.id, portfolioId: board.portfolioId, projectId: board.projectId, boardId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    if (state.tasks.some((t) => t.columnId === columnId)) {
      notify('Move all cards out of this column before deleting it.', 'warning');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      boards: prev.boards.map((b) =>
        b.id === boardId ? { ...b, columns: b.columns.filter((c) => c.id !== columnId) } : b,
      ),
      auditLogs: appendAudit(prev, currentUser, 'board.column.deleted', 'board', boardId, `Removed empty column from ${board.name}.`),
    }));
    syncBackend(`/boards/${boardId}/columns/${columnId}`, { method: 'DELETE' }, snapshot, { label: 'column deletion' });
    return true;
  };

  const createTask: PlannerContextValue['createTask'] = (input) => {
    const project = state.projects.find((p) => p.id === input.projectId);
    const board = state.boards.find((b) => b.projectId === input.projectId);
    if (!project || !board) return false;
    const d = can('task:create', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id, boardId: board.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const targetColId = input.columnId ?? board.columns[0].id;
    const count = state.tasks.filter((t) => t.projectId === project.id).length + 101;
    const newTask: Task = {
      id: `task-${Date.now().toString(36)}`,
      organizationId: state.organization.id,
      projectId: project.id,
      boardId: board.id,
      columnId: targetColId,
      taskKey: `${project.code}-${count}`,
      title: input.title,
      description: input.description,
      assigneeId: input.assigneeId,
      reporterId: currentUser.id,
      priority: input.priority,
      startDate: new Date().toISOString().slice(0, 10),
      dueDate: input.dueDate,
      labels: input.labels,
      estimateHours: input.estimateHours,
      loggedHours: 0,
      positionRank: initialRank(state.tasks.filter((t) => t.columnId === targetColId).length),
      subtasks: [],
      blockingIds: [],
      blockedByIds: [],
      attachments: [],
      comments: [],
      activity: [{ id: `act-${Date.now()}`, actorId: currentUser.id, message: 'Created task', createdAt: new Date().toISOString() }],
      reviewStatus: 'none',
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      tasks: [newTask, ...prev.tasks],
      auditLogs: appendAudit(prev, currentUser, 'task.created', 'task', newTask.id, `Created ${newTask.taskKey}: ${newTask.title}`),
    }));
    syncBackend(
      '/tasks',
      {
        method: 'POST',
        body: {
          projectId: input.projectId,
          columnId: targetColId,
          title: input.title,
          description: input.description,
          assigneeId: input.assigneeId,
          priority: input.priority,
          dueDate: input.dueDate,
          labels: input.labels,
          estimateHours: input.estimateHours,
        },
      },
      snapshot,
      { label: 'task creation' },
    );
    notify(`Created ${newTask.taskKey}`, 'success');
    return true;
  };

  const updateTask = (taskId: string, patch: Partial<Task>) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:edit', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, ...patch, version: t.version + 1, updatedAt: new Date().toISOString() } : t,
      ),
    }));
    const allowedPatch: Record<string, unknown> = {};
    const keys = [
      'title',
      'description',
      'priority',
      'assigneeId',
      'startDate',
      'dueDate',
      'labels',
      'estimateHours',
      'loggedHours',
      'subtasks',
    ] as const;
    for (const k of keys) {
      if (k in patch) allowedPatch[k] = patch[k];
    }
    if (Object.keys(allowedPatch).length > 0) {
      syncBackend(`/tasks/${taskId}`, { method: 'PATCH', body: allowedPatch }, snapshot, { refresh: false, label: 'task update' });
    }
    return true;
  };

  const moveTask = (taskId: string, targetColumnId: string, prevRank?: string | null, nextRank?: string | null) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const board = state.boards.find((b) => b.id === task.boardId);
    const targetCol = board?.columns.find((c) => c.id === targetColumnId);
    if (!board || !targetCol) return false;
    const d = can('task:move', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const boardHasReviewGate = board.columns.some((c) => c.isReviewGate);
    if (targetCol.isDoneColumn && boardHasReviewGate && task.reviewStatus !== 'approved') {
      notify('This board requires independent review approval before a task can enter Done.', 'error');
      return false;
    }
    const snapshot = state;
    const newRank = rankBetween(prevRank, nextRank);
    const countAfter = state.tasks.filter((t) => t.columnId === targetColumnId && t.id !== taskId).length + 1;
    const wipBreach = targetCol.wipLimit !== null && countAfter > targetCol.wipLimit;

    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              columnId: targetColumnId,
              positionRank: newRank,
              reviewStatus: targetCol.isReviewGate ? 'pending' : t.reviewStatus,
              version: t.version + 1,
              updatedAt: new Date().toISOString(),
              activity: [
                { id: `act-${Date.now()}`, actorId: currentUser.id, message: `Moved to ${targetCol.name} (rank ${newRank})`, createdAt: new Date().toISOString() },
                ...t.activity,
              ].slice(0, 30),
            }
          : t,
      ),
    }));

    // Real backend write with optimistic rollback on failure
    if (isAuthenticated && !demoMode) {
      syncMoveTask({
        taskId,
        targetColumnId,
        prevRank,
        nextRank,
        expectedVersion: task.version,
      }).then((res) => {
        if (!res.ok) {
          setState(snapshot);
          notify(res.error || 'Failed to sync card move — reverted.', 'error');
        }
      });
    }

    if (wipBreach) {
      notify(`WIP limit exceeded in ${targetCol.name} (${countAfter}/${targetCol.wipLimit}) — event emitted`, 'warning');
    }
    return true;
  };

  const deleteTask = (taskId: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:delete', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
      auditLogs: appendAudit(prev, currentUser, 'task.deleted', 'task', taskId, `Deleted ${task.taskKey}: ${task.title}`),
    }));
    syncBackend(`/tasks/${taskId}`, { method: 'DELETE' }, snapshot, { label: 'task deletion' });
    notify(`Deleted ${task.taskKey}`, 'success');
    return true;
  };

  const addTaskDependency = (taskId: string, blockedByTaskId: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task || blockedByTaskId === taskId) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:edit', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id === taskId && !t.blockedByIds.includes(blockedByTaskId)) {
          return { ...t, blockedByIds: [...t.blockedByIds, blockedByTaskId] };
        }
        if (t.id === blockedByTaskId && !t.blockingIds.includes(taskId)) {
          return { ...t, blockingIds: [...t.blockingIds, taskId] };
        }
        return t;
      }),
    }));
    syncBackend(
      `/tasks/${taskId}/dependencies`,
      { method: 'POST', body: { blockedByTaskId } },
      snapshot,
      { label: 'dependency link' },
    );
    return true;
  };

  const removeTaskDependency = (taskId: string, blockedByTaskId: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:edit', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => {
        if (t.id === taskId) {
          return { ...t, blockedByIds: t.blockedByIds.filter((id) => id !== blockedByTaskId) };
        }
        if (t.id === blockedByTaskId) {
          return { ...t, blockingIds: t.blockingIds.filter((id) => id !== taskId) };
        }
        return t;
      }),
    }));
    syncBackend(
      `/tasks/${taskId}/dependencies/${blockedByTaskId}`,
      { method: 'DELETE' },
      snapshot,
      { label: 'dependency removal' },
    );
    return true;
  };

  const addTaskAttachment = (taskId: string, name: string, url: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:edit', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              attachments: [
                ...t.attachments,
                { id: `att-${Date.now()}`, name, url, kind: 'link', avScanStatus: 'clean', uploadedAt: new Date().toISOString() },
              ],
            }
          : t,
      ),
    }));
    syncBackend(
      `/tasks/${taskId}/attachments`,
      { method: 'POST', body: { name, url } },
      snapshot,
      { label: 'attachment' },
    );
    return true;
  };

  const addComment = (taskId: string, body: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can('task:comment', {
      orgId: task.organizationId,
      portfolioId: project?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId,
    });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              comments: [
                ...t.comments,
                { id: `c-${Date.now()}`, authorId: currentUser.id, body, kind: 'comment', createdAt: new Date().toISOString() },
              ],
              activity: [{ id: `act-${Date.now()}`, actorId: currentUser.id, message: 'Added a comment', createdAt: new Date().toISOString() }, ...t.activity],
            }
          : t,
      ),
    }));
    syncBackend(`/tasks/${taskId}/comments`, { method: 'POST', body: { body } }, snapshot, { label: 'comment' });
    return true;
  };

  const reviewTask = (taskId: string, decision: 'approve' | 'reject', note: string) => {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const project = state.projects.find((p) => p.id === task.projectId);
    const d = can(
      'task:approve_review',
      { orgId: task.organizationId, portfolioId: project?.portfolioId, projectId: task.projectId, boardId: task.boardId, taskId },
      { resourceAuthorId: task.reporterId, resourceAssigneeId: task.assigneeId },
    );
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const board = state.boards.find((b) => b.id === task.boardId);
    const doneCol = board?.columns.find((c) => c.isDoneColumn);
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              columnId: decision === 'approve' && doneCol ? doneCol.id : t.columnId,
              reviewStatus: decision === 'approve' ? 'approved' : 'rejected',
              reviewedBy: currentUser.id,
              reviewedAt: new Date().toISOString(),
              comments: [
                ...t.comments,
                {
                  id: `c-${Date.now()}`,
                  authorId: currentUser.id,
                  body: note || (decision === 'approve' ? 'Approved in review.' : 'Changes requested.'),
                  kind: decision === 'approve' ? 'approval' : 'rejection',
                  createdAt: new Date().toISOString(),
                },
              ],
              activity: [
                { id: `act-${Date.now()}`, actorId: currentUser.id, message: decision === 'approve' ? 'Approved task review' : 'Rejected task review', createdAt: new Date().toISOString() },
                ...t.activity,
              ],
            }
          : t,
      ),
      auditLogs: appendAudit(prev, currentUser, `task.review.${decision}d`, 'task', taskId, `${decision === 'approve' ? 'Approved' : 'Rejected'} ${task.taskKey}.`),
    }));
    syncBackend(`/tasks/${taskId}/review`, { method: 'POST', body: { decision, note } }, snapshot, { label: 'task review' });
    notify(`${task.taskKey} ${decision === 'approve' ? 'approved' : 'rejected'}`, decision === 'approve' ? 'success' : 'warning');
    return true;
  };

  const createRisk: PlannerContextValue['createRisk'] = (input) => {
    const project = state.projects.find((p) => p.id === input.projectId);
    if (!project) return false;
    const d = can('risk:manage', { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const entry: RiskDecision = { ...input, id: `rk-${Date.now().toString(36)}`, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      risks: [entry, ...prev.risks],
      auditLogs: appendAudit(prev, currentUser, `${entry.entryType}.created`, 'project', project.id, `Logged ${entry.severity} ${entry.entryType}: ${entry.title}`),
    }));
    syncBackend('/risks', { method: 'POST', body: { projectId: input.projectId, entryType: input.entryType, title: input.title, description: input.description, severity: input.severity, likelihood: input.likelihood, mitigation: input.mitigation, rollsUpToPortfolio: input.rollsUpToPortfolio } }, snapshot, { label: 'risk entry' });
    notify(`Logged ${entry.entryType}: ${entry.title}`, 'success');
    return true;
  };

  const updateRiskStatus = (riskId: string, status: RiskDecision['status']) => {
    const risk = state.risks.find((r) => r.id === riskId);
    if (!risk) return false;
    const project = state.projects.find((p) => p.id === risk.projectId);
    const d = can('risk:manage', { orgId: state.organization.id, portfolioId: project?.portfolioId, projectId: risk.projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({ ...prev, risks: prev.risks.map((r) => (r.id === riskId ? { ...r, status } : r)) }));
    syncBackend(`/risks/${riskId}`, { method: 'PATCH', body: { status } }, snapshot, { label: 'risk update' });
    return true;
  };

  const deleteRisk = (riskId: string) => {
    const risk = state.risks.find((r) => r.id === riskId);
    if (!risk) return false;
    const project = state.projects.find((p) => p.id === risk.projectId);
    const d = can('risk:manage', { orgId: state.organization.id, portfolioId: project?.portfolioId, projectId: risk.projectId });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      risks: prev.risks.filter((r) => r.id !== riskId),
      auditLogs: appendAudit(prev, currentUser, `${risk.entryType}.deleted`, 'project', risk.projectId, `Deleted ${risk.entryType}: ${risk.title}`),
    }));
    syncBackend(`/risks/${riskId}`, { method: 'DELETE' }, snapshot, { label: 'risk deletion' });
    notify(`Deleted ${risk.entryType}`, 'success');
    return true;
  };

  const updateResource = (userId: string, patch: Partial<ResourceProfile>) => {
    const d = can('resource:edit', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      resources: prev.resources.map((r) => {
        if (r.userId !== userId) return r;
        const next = { ...r, ...patch };
        const util = next.weeklyCapacityHours > 0 ? next.allocatedHours / next.weeklyCapacityHours : 0;
        if (!patch.availabilityStatus) {
          next.availabilityStatus = util > 1 ? 'overallocated' : util >= 0.85 ? 'near_capacity' : 'available';
        }
        return next;
      }),
      auditLogs: appendAudit(prev, currentUser, 'resource.updated', 'org', state.organization.id, `Updated capacity profile for ${userId}.`),
    }));
    syncBackend(`/resources/${userId}`, { method: 'PATCH', body: { weeklyCapacityHours: patch.weeklyCapacityHours, allocatedHours: patch.allocatedHours, skills: patch.skills } }, snapshot, { label: 'resource update' });
    return true;
  };

  const addResource = (userId: string, weeklyCapacityHours: number, allocatedHours: number, skills: string[]) => {
    const d = can('resource:edit', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    if (state.resources.some((r) => r.userId === userId)) {
      notify('Resource profile already exists for this user.', 'warning');
      return false;
    }
    const snapshot = state;
    const util = weeklyCapacityHours > 0 ? allocatedHours / weeklyCapacityHours : 0;
    const status: ResourceProfile['availabilityStatus'] =
      util > 1 ? 'overallocated' : util >= 0.85 ? 'near_capacity' : 'available';
    setState((prev) => ({
      ...prev,
      resources: [...prev.resources, { userId, weeklyCapacityHours, allocatedHours, skills, availabilityStatus: status }],
      auditLogs: appendAudit(prev, currentUser, 'resource.added', 'org', state.organization.id, `Added resource profile for ${userId}.`),
    }));
    syncBackend('/resources', { method: 'POST', body: { userId, weeklyCapacityHours, allocatedHours, skills } }, snapshot, { label: 'resource add' });
    notify('Resource profile added', 'success');
    return true;
  };

  const deleteResource = (userId: string) => {
    const d = can('resource:edit', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      resources: prev.resources.filter((r) => r.userId !== userId),
      auditLogs: appendAudit(prev, currentUser, 'resource.deleted', 'org', state.organization.id, `Removed resource capacity profile for ${userId}.`),
    }));
    syncBackend(`/resources/${userId}`, { method: 'DELETE' }, snapshot, { label: 'resource deletion' });
    notify('Resource removed', 'success');
    return true;
  };

  const toggleRolePermission = (roleKey: string, action: Action) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    // Prevent Super Admin / Org Admin lockout on core admin rights
    if (roleKey === 'org_admin' && ['org:manage_users', 'org:create_custom_role', 'org:manage_settings'].includes(action)) {
      notify('Core Org Admin permissions are locked to prevent admin lockout.', 'warning');
      return false;
    }
    const currentRole = getAllRoles().find((r) => r.key === roleKey);
    if (!currentRole) return false;
    const snapshot = state;
    const has = currentRole.permissions.includes(action);
    const nextPerms = has ? currentRole.permissions.filter((a) => a !== action) : [...currentRole.permissions, action];

    setState((prev) => ({
      ...prev,
      rolePermissionOverrides: { ...(prev.rolePermissionOverrides ?? {}), [roleKey]: nextPerms },
      customRoles: prev.customRoles.map((r) => (r.key === roleKey ? { ...r, permissions: nextPerms } : r)),
      auditLogs: appendAudit(
        prev,
        currentUser,
        'role.permission.toggled',
        'org',
        state.organization.id,
        `${has ? 'Revoked' : 'Granted'} ${action} on role '${roleKey}'.`,
      ),
    }));
    syncBackend(`/rbac/roles/${roleKey}/permissions`, { method: 'PATCH', body: { permissions: nextPerms } }, snapshot, { label: 'role permissions' });
    return true;
  };

  const applyRolePermissionChanges = (changes: { roleKey: string; action: Action; grant: boolean }[]) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    if (!changes.length) return true;
    const snapshot = state;
    const rolesByKey = new Map(getAllRoles().map((r) => [r.key, new Set(r.permissions)]));
    const touchedKeys = new Set<string>();
    for (const c of changes) {
      const set = rolesByKey.get(c.roleKey);
      if (!set) continue;
      if (c.roleKey === 'org_admin' && !c.grant && ['org:manage_users', 'org:create_custom_role', 'org:manage_settings'].includes(c.action)) {
        continue;
      }
      if (c.grant) set.add(c.action);
      else set.delete(c.action);
      touchedKeys.add(c.roleKey);
    }
    const nextOverrides: Record<string, Action[]> = { ...(state.rolePermissionOverrides ?? {}) };
    touchedKeys.forEach((key) => {
      nextOverrides[key] = Array.from(rolesByKey.get(key) ?? []);
    });
    setState((prev) => ({
      ...prev,
      rolePermissionOverrides: nextOverrides,
      customRoles: prev.customRoles.map((r) => (touchedKeys.has(r.key) ? { ...r, permissions: nextOverrides[r.key] } : r)),
      auditLogs: appendAudit(
        prev,
        currentUser,
        'role.permissions.updated',
        'org',
        state.organization.id,
        `Updated permissions for ${touchedKeys.size} role(s) (${changes.length} change(s)).`,
      ),
    }));
    if (isAuthenticated && !demoMode) {
      Promise.all(
        Array.from(touchedKeys).map((key) =>
          apiRequest(`/rbac/roles/${key}/permissions`, {
            method: 'PATCH',
            body: { permissions: nextOverrides[key] },
          }),
        ),
      ).then((results) => {
        const failed = results.find((r) => !r.ok);
        if (failed) {
          setState(snapshot);
          notify(failed.error || 'Failed to save permission matrix — reverted.', 'error');
          return;
        }
        refreshFromBackend();
      });
    }
    return true;
  };

  const setUserRole = (userId: string, roleKey: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const target = state.users.find((u) => u.id === userId);
    if (!target) return false;
    if (target.isSuperAdmin && roleKey !== 'org_admin') {
      notify('Super Admin must keep the Org Admin role.', 'warning');
      return false;
    }
    const snapshot = state;
    const prevRole = target.defaultRole;
    const getsOrgBinding = roleKey === 'org_admin' || roleKey === 'resource_manager';
    setState((prev) => {
      const filteredBindings = prev.roleBindings.filter(
        (rb) => !(rb.userId === userId && rb.scopeType === 'org' && rb.scopeId === prev.organization.id),
      );
      const nextBindings = getsOrgBinding
        ? [
            {
              id: `rb-${Date.now()}`,
              userId,
              roleKey,
              scopeType: 'org' as ScopeType,
              scopeId: prev.organization.id,
              grantedBy: currentUser.id,
              createdAt: new Date().toISOString(),
            },
            ...filteredBindings,
          ]
        : filteredBindings;
      return {
        ...prev,
        users: prev.users.map((u) =>
          u.id === userId ? { ...u, defaultRole: roleKey, isGuest: roleKey === 'guest' } : u,
        ),
        roleBindings: nextBindings,
        auditLogs: appendAudit(
          prev,
          currentUser,
          'user.role.updated',
          'org',
          prev.organization.id,
          `Updated ${target.email} role: '${prevRole}' → '${roleKey}'.`,
        ),
      };
    });
    syncBackend(`/rbac/users/${userId}/role`, { method: 'POST', body: { roleKey } }, snapshot, { label: 'user role update' });
    notify(`Updated ${target.fullName} → ${roleKey.replace('_', ' ')}${getsOrgBinding ? '' : ' (assign portfolios/projects below)'}`, 'success');
    return true;
  };

  const addUser = (fullName: string, email: string, roleKey: string, department: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const emailLower = email.trim().toLowerCase();
    if (state.users.some((u) => u.email.toLowerCase() === emailLower)) {
      notify('A user with this email already exists.', 'warning');
      return false;
    }
    const snapshot = state;
    const initials = fullName.trim().split(/\s+/).map((p) => p[0]?.toUpperCase() ?? '').join('').slice(0, 2) || 'NU';
    const id = `user-${Date.now().toString(36)}`;
    const colors = ['bg-indigo-600', 'bg-emerald-600', 'bg-sky-600', 'bg-violet-600', 'bg-amber-600', 'bg-teal-600'];
    const getsOrgBinding = roleKey === 'org_admin' || roleKey === 'resource_manager';
    const newUser: User = {
      id,
      organizationId: state.organization.id,
      email: emailLower,
      fullName: fullName.trim(),
      initials,
      title: roleKey === 'guest' ? 'Guest (Limited Access)' : department || 'Team Member',
      department: department || 'General',
      isGuest: roleKey === 'guest',
      defaultRole: roleKey,
      avatarColor: colors[state.users.length % colors.length],
    };
    setState((prev) => ({
      ...prev,
      users: [...prev.users, newUser],
      roleBindings: getsOrgBinding
        ? [
            {
              id: `rb-${Date.now()}`,
              userId: id,
              roleKey,
              scopeType: 'org',
              scopeId: prev.organization.id,
              grantedBy: currentUser.id,
              createdAt: new Date().toISOString(),
            },
            ...prev.roleBindings,
          ]
        : prev.roleBindings,
      auditLogs: appendAudit(prev, currentUser, 'user.created', 'org', prev.organization.id, `Added user ${emailLower} with role '${roleKey}'.`),
    }));
    syncBackend('/rbac/users', { method: 'POST', body: { fullName: fullName.trim(), email: emailLower, roleKey, department: department || 'General' } }, snapshot, { label: 'user creation' });
    notify(`Added ${fullName} (${roleKey.replace('_', ' ')})`, 'success');
    return true;
  };

  const deleteUser = (userId: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const target = state.users.find((u) => u.id === userId);
    if (!target) return false;
    if (target.isSuperAdmin) {
      notify('Super Admin cannot be deleted.', 'error');
      return false;
    }
    if (target.id === currentUser.id) {
      notify('You cannot delete your own active session user.', 'warning');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      users: prev.users.filter((u) => u.id !== userId),
      roleBindings: prev.roleBindings.filter((rb) => rb.userId !== userId),
      resources: prev.resources.filter((r) => r.userId !== userId),
      auditLogs: appendAudit(prev, currentUser, 'user.deleted', 'org', prev.organization.id, `Removed user ${target.email}.`),
    }));
    syncBackend(`/rbac/users/${userId}`, { method: 'DELETE' }, snapshot, { label: 'user deletion' });
    notify(`Removed user ${target.fullName}`, 'success');
    return true;
  };

  const removeRoleBinding = (id: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      roleBindings: prev.roleBindings.filter((rb) => rb.id !== id),
      auditLogs: appendAudit(prev, currentUser, 'role.binding.removed', 'org', state.organization.id, `Removed role binding ${id}.`),
    }));
    syncBackend(`/rbac/bindings/${id}`, { method: 'DELETE' }, snapshot, { label: 'binding removal' });
    return true;
  };

  const createCustomRole = (name: string, description: string, permissions: Action[]) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const role: RoleDefinition = { id: `role-custom-${Date.now()}`, key, name, description, isSystem: false, permissions };
    setState((prev) => ({
      ...prev,
      customRoles: [...prev.customRoles, role],
      auditLogs: appendAudit(prev, currentUser, 'role.custom.created', 'org', state.organization.id, `Created custom role "${name}" with ${permissions.length} actions.`),
    }));
    syncBackend('/rbac/roles', { method: 'POST', body: { name, description, permissions } }, snapshot, { label: 'custom role' });
    notify(`Created custom role "${name}"`, 'success');
    return true;
  };

  const addRoleBinding = (userId: string, roleKey: string, scopeType: ScopeType, scopeId: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const binding: RoleBinding = { id: `rb-${Date.now()}`, userId, roleKey, scopeType, scopeId, grantedBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      users: prev.users.map((u) =>
        u.id === userId && roleKey !== 'guest' && u.isGuest
          ? { ...u, isGuest: false, defaultRole: u.defaultRole === 'guest' ? roleKey : u.defaultRole }
          : u,
      ),
      roleBindings: [binding, ...prev.roleBindings],
      auditLogs: appendAudit(prev, currentUser, 'role.binding.created', scopeType, scopeId, `Granted ${roleKey} to ${userId} at ${scopeType}:${scopeId}.`),
    }));
    syncBackend('/rbac/bindings', { method: 'POST', body: { userId, roleKey, scopeType, scopeId } }, snapshot, { label: 'role binding' });
    notify('Role binding added & audited', 'success');
    return true;
  };

  const addPolicyOverride: PlannerContextValue['addPolicyOverride'] = (input) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const ov: PolicyOverride = { ...input, id: `ov-${Date.now()}`, createdBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      policyOverrides: [ov, ...prev.policyOverrides],
      auditLogs: appendAudit(prev, currentUser, 'policy.override.created', input.scopeType, input.scopeId, `Added explicit ${input.effect.toUpperCase()} for ${input.action} on ${input.userId}.`),
    }));
    syncBackend('/rbac/overrides', { method: 'POST', body: input }, snapshot, { label: 'policy override' });
    notify(`Explicit ${input.effect.toUpperCase()} override created`, 'success');
    return true;
  };

  const removePolicyOverride = (id: string) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      policyOverrides: prev.policyOverrides.filter((o) => o.id !== id),
      auditLogs: appendAudit(prev, currentUser, 'policy.override.removed', 'org', state.organization.id, `Removed policy override ${id}.`),
    }));
    syncBackend(`/rbac/overrides/${id}`, { method: 'DELETE' }, snapshot, { label: 'override removal' });
    return true;
  };

  const addGuestShare: PlannerContextValue['addGuestShare'] = (input) => {
    const project = input.scopeType === 'project' ? state.projects.find((p) => p.id === input.scopeId) : undefined;
    const d = can('guest:share', { orgId: state.organization.id, portfolioId: project?.portfolioId, projectId: project?.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const gs: GuestShare = { ...input, id: `gs-${Date.now()}`, sharedBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      guestShares: [gs, ...prev.guestShares],
      auditLogs: appendAudit(prev, currentUser, 'guest.share.created', input.scopeType, input.scopeId, `Shared ${input.scopeType} ${input.scopeId} with guest ${input.guestUserId}.`),
    }));
    syncBackend('/rbac/guest-shares', { method: 'POST', body: input }, snapshot, { label: 'guest share' });
    notify('Guest share granted & logged', 'success');
    return true;
  };

  const removeGuestShare = (id: string) => {
    const d = can('guest:share', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    setState((prev) => ({
      ...prev,
      guestShares: prev.guestShares.filter((g) => g.id !== id),
      auditLogs: appendAudit(prev, currentUser, 'guest.share.revoked', 'org', state.organization.id, `Revoked guest share ${id}.`),
    }));
    syncBackend(`/rbac/guest-shares/${id}`, { method: 'DELETE' }, snapshot, { label: 'guest share removal' });
    return true;
  };

  const addWebhook = (name: string, targetUrl: string, events: string[]) => {
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const wh: WebhookConfig = { id: `wh-${Date.now()}`, name, targetUrl, events, isActive: true, createdAt: new Date().toISOString() };
    setState((prev) => ({ ...prev, webhooks: [...prev.webhooks, wh] }));
    syncBackend('/webhooks', { method: 'POST', body: { name, targetUrl, events } }, snapshot, { label: 'webhook' });
    notify(`Webhook "${name}" registered`, 'success');
    return true;
  };

  const toggleSso = () => {
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const snapshot = state;
    const nextVal = !state.organization.ssoEnforced;
    setState((prev) => ({
      ...prev,
      organization: { ...prev.organization, ssoEnforced: nextVal },
      auditLogs: appendAudit(prev, currentUser, 'org.sso.toggled', 'org', state.organization.id, `Toggled SSO enforcement to ${nextVal}.`),
    }));
    syncBackend('/org/settings', { method: 'PATCH', body: { ssoEnforced: nextVal } }, snapshot, { label: 'SSO setting' });
    return true;
  };

  return (
    <PlannerContext.Provider
      value={{
        state,
        currentUser,
        backendOnline,
        syncState,
        syncDetail,
        authChecked,
        isAuthenticated,
        demoMode,
        darkMode,
        toggleDarkMode,
        toast,
        notify,
        dismissToast: () => setToast(null),
        can,
        visibleProjects,
        visibleTasks,
        visibleUsers,
        visibleRisks,
        getProjectCompletion,
        switchUser,
        resetDemoData,
        refreshFromBackend,
        createProject,
        updateProjectStatus,
        moveProjectStage,
        approveProjectGate,
        toggleArchiveProject,
        deleteProject,
        createPortfolio,
        deletePortfolio,
        addColumn,
        updateColumn,
        deleteColumn,
        createTask,
        updateTask,
        moveTask,
        deleteTask,
        addTaskDependency,
        removeTaskDependency,
        addTaskAttachment,
        addComment,
        reviewTask,
        createRisk,
        updateRiskStatus,
        deleteRisk,
        updateResource,
        addResource,
        deleteResource,
        getAllRoles,
        toggleRolePermission,
        applyRolePermissionChanges,
        createCustomRole,
        setUserRole,
        addUser,
        deleteUser,
        addRoleBinding,
        removeRoleBinding,
        addPolicyOverride,
        removePolicyOverride,
        addGuestShare,
        removeGuestShare,
        addWebhook,
        toggleSso,
      }}
    >
      {children}
    </PlannerContext.Provider>
  );
}

export function usePlanner() {
  const ctx = useContext(PlannerContext);
  if (!ctx) throw new Error('usePlanner must be used inside PlannerProvider');
  return ctx;
}
