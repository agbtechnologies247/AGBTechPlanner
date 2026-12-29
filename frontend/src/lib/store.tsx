'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { checkBackendHealth } from './apiClient';
import { simpleHash } from './format';
import { initialRank, rankBetween } from './lexorank';
import { evaluatePermission, type PolicyDecision, type ScopeChain } from './rbac';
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
  addComment: (taskId: string, body: string) => boolean;
  reviewTask: (taskId: string, decision: 'approve' | 'reject', note: string) => boolean;
  // Risks, Resources, RBAC, Settings
  createRisk: (input: Omit<RiskDecision, 'id' | 'createdAt'>) => boolean;
  updateRiskStatus: (riskId: string, status: RiskDecision['status']) => boolean;
  updateResource: (userId: string, patch: Partial<ResourceProfile>) => boolean;
  createCustomRole: (name: string, description: string, permissions: Action[]) => boolean;
  addRoleBinding: (userId: string, roleKey: string, scopeType: ScopeType, scopeId: string) => boolean;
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
  const [state, setState] = useState<PlannerState>(INITIAL_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        setState(JSON.parse(saved) as PlannerState);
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
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state, hydrated]);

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
      customRoles: state.customRoles,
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
    [state.projects, state.roleBindings, state.policyOverrides, state.guestShares, state.customRoles, currentUser],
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
    setState((prev) => ({
      ...prev,
      projects: [...prev.projects, newProject],
      boards: [...prev.boards, newBoard],
      auditLogs: appendAudit(prev, currentUser, 'project.created', 'project', projectId, `Created project ${newProject.code} (${newProject.name}).`),
    }));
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
    const health = status === 'off_track' ? 'red' : status === 'at_risk' || status === 'on_hold' ? 'amber' : 'green';
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, status, health, version: p.version + 1 } : p)),
      auditLogs: appendAudit(prev, currentUser, 'portfolio.health_changed', 'project', projectId, `Changed ${project.code} status to ${status}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, portfolioStage: stage, version: p.version + 1 } : p)),
      auditLogs: appendAudit(prev, currentUser, 'portfolio.stage_changed', 'project', projectId, `Moved ${project.code} to ${stage.replace('_', ' ')}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId
          ? { ...p, portfolioStage: 'active_delivery', gateApprovedBy: currentUser.id, gateApprovedAt: new Date().toISOString(), version: p.version + 1 }
          : p,
      ),
      auditLogs: appendAudit(prev, currentUser, 'project.gate_approved', 'project', projectId, `Approved commitment gate for ${project.code}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, isArchived: !p.isArchived } : p)),
      auditLogs: appendAudit(prev, currentUser, project.isArchived ? 'project.restored' : 'project.archived', 'project', projectId, `${project.isArchived ? 'Restored' : 'Archived'} ${project.code}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      boards: prev.boards.map((b) =>
        b.id === boardId
          ? { ...b, columns: b.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c)) }
          : b,
      ),
      auditLogs: appendAudit(prev, currentUser, 'board.column.updated', 'board', boardId, `Updated column settings on ${board.name}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      boards: prev.boards.map((b) =>
        b.id === boardId ? { ...b, columns: b.columns.filter((c) => c.id !== columnId) } : b,
      ),
      auditLogs: appendAudit(prev, currentUser, 'board.column.deleted', 'board', boardId, `Removed empty column from ${board.name}.`),
    }));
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
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, ...patch, version: t.version + 1, updatedAt: new Date().toISOString() } : t,
      ),
    }));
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
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.id !== taskId),
      auditLogs: appendAudit(prev, currentUser, 'task.deleted', 'task', taskId, `Deleted ${task.taskKey}: ${task.title}`),
    }));
    notify(`Deleted ${task.taskKey}`, 'success');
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
    const entry: RiskDecision = { ...input, id: `rk-${Date.now().toString(36)}`, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      risks: [entry, ...prev.risks],
      auditLogs: appendAudit(prev, currentUser, `${entry.entryType}.created`, 'project', project.id, `Logged ${entry.severity} ${entry.entryType}: ${entry.title}`),
    }));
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
    setState((prev) => ({ ...prev, risks: prev.risks.map((r) => (r.id === riskId ? { ...r, status } : r)) }));
    return true;
  };

  const updateResource = (userId: string, patch: Partial<ResourceProfile>) => {
    const d = can('resource:edit', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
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
    return true;
  };

  const createCustomRole = (name: string, description: string, permissions: Action[]) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const role: RoleDefinition = { id: `role-custom-${Date.now()}`, key, name, description, isSystem: false, permissions };
    setState((prev) => ({
      ...prev,
      customRoles: [...prev.customRoles, role],
      auditLogs: appendAudit(prev, currentUser, 'role.custom.created', 'org', state.organization.id, `Created custom role "${name}" with ${permissions.length} actions.`),
    }));
    notify(`Created custom role "${name}"`, 'success');
    return true;
  };

  const addRoleBinding = (userId: string, roleKey: string, scopeType: ScopeType, scopeId: string) => {
    const d = can('org:manage_users', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const binding: RoleBinding = { id: `rb-${Date.now()}`, userId, roleKey, scopeType, scopeId, grantedBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      roleBindings: [binding, ...prev.roleBindings],
      auditLogs: appendAudit(prev, currentUser, 'role.binding.created', scopeType, scopeId, `Granted ${roleKey} to ${userId} at ${scopeType}:${scopeId}.`),
    }));
    notify('Role binding added & audited', 'success');
    return true;
  };

  const addPolicyOverride: PlannerContextValue['addPolicyOverride'] = (input) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const ov: PolicyOverride = { ...input, id: `ov-${Date.now()}`, createdBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      policyOverrides: [ov, ...prev.policyOverrides],
      auditLogs: appendAudit(prev, currentUser, 'policy.override.created', input.scopeType, input.scopeId, `Added explicit ${input.effect.toUpperCase()} for ${input.action} on ${input.userId}.`),
    }));
    notify(`Explicit ${input.effect.toUpperCase()} override created`, 'success');
    return true;
  };

  const removePolicyOverride = (id: string) => {
    const d = can('org:create_custom_role', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    setState((prev) => ({
      ...prev,
      policyOverrides: prev.policyOverrides.filter((o) => o.id !== id),
      auditLogs: appendAudit(prev, currentUser, 'policy.override.removed', 'org', state.organization.id, `Removed policy override ${id}.`),
    }));
    return true;
  };

  const addGuestShare: PlannerContextValue['addGuestShare'] = (input) => {
    const project = input.scopeType === 'project' ? state.projects.find((p) => p.id === input.scopeId) : undefined;
    const d = can('guest:share', { orgId: state.organization.id, portfolioId: project?.portfolioId, projectId: project?.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const gs: GuestShare = { ...input, id: `gs-${Date.now()}`, sharedBy: currentUser.id, createdAt: new Date().toISOString() };
    setState((prev) => ({
      ...prev,
      guestShares: [gs, ...prev.guestShares],
      auditLogs: appendAudit(prev, currentUser, 'guest.share.created', input.scopeType, input.scopeId, `Shared ${input.scopeType} ${input.scopeId} with guest ${input.guestUserId}.`),
    }));
    notify('Guest share granted & logged', 'success');
    return true;
  };

  const removeGuestShare = (id: string) => {
    const d = can('guest:share', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    setState((prev) => ({
      ...prev,
      guestShares: prev.guestShares.filter((g) => g.id !== id),
      auditLogs: appendAudit(prev, currentUser, 'guest.share.revoked', 'org', state.organization.id, `Revoked guest share ${id}.`),
    }));
    return true;
  };

  const addWebhook = (name: string, targetUrl: string, events: string[]) => {
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    const wh: WebhookConfig = { id: `wh-${Date.now()}`, name, targetUrl, events, isActive: true, createdAt: new Date().toISOString() };
    setState((prev) => ({ ...prev, webhooks: [...prev.webhooks, wh] }));
    notify(`Webhook "${name}" registered`, 'success');
    return true;
  };

  const toggleSso = () => {
    const d = can('org:manage_settings', { orgId: state.organization.id });
    if (!d.allowed) {
      notify(d.reason, 'error');
      return false;
    }
    setState((prev) => ({
      ...prev,
      organization: { ...prev.organization, ssoEnforced: !prev.organization.ssoEnforced },
      auditLogs: appendAudit(prev, currentUser, 'org.sso.toggled', 'org', state.organization.id, `Toggled SSO enforcement to ${!prev.organization.ssoEnforced}.`),
    }));
    return true;
  };

  return (
    <PlannerContext.Provider
      value={{
        state,
        currentUser,
        backendOnline,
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
        createProject,
        updateProjectStatus,
        moveProjectStage,
        approveProjectGate,
        toggleArchiveProject,
        addColumn,
        updateColumn,
        deleteColumn,
        createTask,
        updateTask,
        moveTask,
        deleteTask,
        addComment,
        reviewTask,
        createRisk,
        updateRiskStatus,
        updateResource,
        createCustomRole,
        addRoleBinding,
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
