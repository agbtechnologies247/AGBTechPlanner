'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Diamond,
  ExternalLink,
  Layers,
  LayoutGrid,
  Link2,
  List,
  Lock,
  Plus,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { formatINR, formatShortDate, getDueWeekBucket, isOverdue } from '@/lib/format';
import { compareRanks } from '@/lib/lexorank';
import { usePlanner } from '@/lib/store';
import type { HealthStatus, Priority, Project, Task, ViewKey } from '@/lib/types';

type LensKey = 'all' | 'blocked' | 'critical_path';
type DensityKey = 'comfortable' | 'compact';
type SwimlaneGroupKey = 'portfolio' | 'owner' | 'due_week' | 'blocker';
type PresetKey = 'all_active' | 'exec_risks' | 'awaiting_review' | 'overdue';

const RAG_RAIL: Record<HealthStatus, string> = {
  green: 'before:bg-emerald-500',
  amber: 'before:bg-amber-500',
  red: 'before:bg-rose-500',
};

const RAG_DOT: Record<HealthStatus, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-rose-500',
};

const COL_DOT: Record<string, string> = {
  slate: 'bg-slate-400',
  sky: 'bg-sky-500',
  indigo: 'bg-indigo-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  emerald: 'bg-emerald-500',
};

function PriorityGlyph({ priority }: { priority: Priority }) {
  const color =
    priority === 'critical'
      ? 'text-rose-500'
      : priority === 'high'
        ? 'text-amber-500'
        : priority === 'medium'
          ? 'text-slate-400'
          : 'text-slate-300 dark:text-slate-600';
  const bars = priority === 'critical' ? 3 : priority === 'high' ? 3 : priority === 'medium' ? 2 : 1;
  return (
    <span className={`inline-flex items-end gap-[1.5px] h-3 ${color}`} title={`Priority: ${priority}`}>
      <span className={`w-[2.5px] rounded-[1px] h-[5px] ${bars >= 1 ? 'bg-current' : 'bg-current opacity-25'}`} />
      <span className={`w-[2.5px] rounded-[1px] h-[8px] ${bars >= 2 ? 'bg-current' : 'bg-current opacity-25'}`} />
      <span className={`w-[2.5px] rounded-[1px] h-[11px] ${bars >= 3 ? 'bg-current' : 'bg-current opacity-25'}`} />
    </span>
  );
}

function daysSince(iso: string): number {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.floor((Date.now() - d.getTime()) / 86_400_000));
}

function KanbanCard({
  task,
  project,
  isDone,
  showProjectCode,
  density,
  spotlightState,
  spotlightBadge,
  canEdit,
  canMove,
  currentUserId,
  onSelect,
  onDragStart,
  onDragEnd,
  onHoverStart,
  onHoverEnd,
  onClaim,
  onAdvance,
  allTasks,
}: {
  task: Task;
  project?: Project;
  isDone: boolean;
  showProjectCode?: boolean;
  density: DensityKey;
  spotlightState: 'none' | 'self' | 'upstream' | 'downstream' | 'dimmed';
  spotlightBadge?: string;
  canEdit: boolean;
  canMove: boolean;
  currentUserId: string;
  onSelect: () => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onHoverStart: () => void;
  onHoverEnd: () => void;
  onClaim: () => void;
  onAdvance?: () => void;
  allTasks: Task[];
}) {
  const { state } = usePlanner();
  const assignee = state.users.find((u) => u.id === task.assigneeId);
  const doneSubs = task.subtasks.filter((s) => s.isDone).length;
  const overdue = isOverdue(task.dueDate, isDone);
  const health: HealthStatus = project?.health ?? (overdue ? 'red' : task.priority === 'critical' ? 'amber' : 'green');
  const effortPct = task.estimateHours > 0 ? Math.min(100, Math.round((task.loggedHours / task.estimateHours) * 100)) : 0;
  const ageDays = daysSince(task.updatedAt);
  const isAged = !isDone && ageDays >= 7;

  // Determine first unresolved blocker key for directional pill
  const firstBlocker = task.blockedByIds
    .map((id) => allTasks.find((t) => t.id === id))
    .find(Boolean);

  const spotlightCls =
    spotlightState === 'dimmed'
      ? 'opacity-30 grayscale-[35%]'
      : spotlightState === 'upstream'
        ? 'ring-2 ring-amber-500/80 opacity-100 z-10'
        : spotlightState === 'downstream'
          ? 'ring-2 ring-sky-500/80 opacity-100 z-10'
          : spotlightState === 'self'
            ? 'ring-2 ring-indigo-500/70 opacity-100 z-10'
            : 'opacity-100';

  const visibleLabels = task.labels.slice(0, 2);
  const extraLabelCount = Math.max(0, task.labels.length - 2);
  const isCriticalPath = task.priority === 'critical' || task.blockingIds.length > 0;

  // COMPACT single-line Linear/Jira strip density
  if (density === 'compact') {
    return (
      <div
        role="button"
        tabIndex={0}
        draggable={canMove}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onMouseEnter={onHoverStart}
        onMouseLeave={onHoverEnd}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        className={`group relative overflow-hidden h-8 px-2.5 pl-3 flex items-center gap-2 rounded-md border border-slate-200/80 dark:border-slate-800 bg-[var(--surface)] hover:border-indigo-400/60 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${RAG_RAIL[health]} ${spotlightCls}`}
      >
        <PriorityGlyph priority={task.priority} />
        <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)] shrink-0">{task.taskKey}</span>
        <span className="text-[11px] font-medium truncate flex-1 text-[var(--text)]">{task.title}</span>
        {firstBlocker && (
          <Lock className="w-3 h-3 text-rose-500 shrink-0" />
        )}
        <span className={`text-[10px] tabular-nums shrink-0 ${overdue ? 'text-rose-500 font-semibold' : 'text-[var(--text-muted)]'}`}>
          {formatShortDate(task.dueDate)}
        </span>
        {assignee && (
          <span className={`w-4 h-4 rounded-full ${assignee.avatarColor} text-white text-[8px] font-bold flex items-center justify-center shrink-0`}>
            {assignee.initials}
          </span>
        )}
      </div>
    );
  }

  // COMFORTABLE 3-band progressive-disclosure card
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={canMove}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onMouseEnter={onHoverStart}
      onMouseLeave={onHoverEnd}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group relative overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-[var(--surface)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-indigo-400/60 dark:hover:border-indigo-500/50 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70 before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${RAG_RAIL[health]} ${spotlightCls}`}
    >
      {/* Spotlight directional pill */}
      {spotlightBadge && (
        <div
          className={`absolute top-1 left-2.5 z-20 px-1.5 py-[1px] rounded-full text-[9px] font-semibold uppercase tracking-wide ${
            spotlightState === 'upstream'
              ? 'bg-amber-500 text-slate-950'
              : 'bg-sky-500 text-white'
          }`}
        >
          {spotlightBadge}
        </div>
      )}

      {/* Floating hover quick-action rail */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute top-1.5 right-1.5 z-20 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-100 flex items-center gap-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 shadow-sm p-0.5 backdrop-blur-xs"
      >
        {canEdit && task.assigneeId !== currentUserId && (
          <button
            onClick={onClaim}
            title="Assign to me"
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-indigo-600"
          >
            <UserCheck className="w-3 h-3" />
          </button>
        )}
        {canMove && onAdvance && !isDone && (
          <button
            onClick={onAdvance}
            title="Advance to next column"
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-emerald-600"
          >
            <ArrowRight className="w-3 h-3" />
          </button>
        )}
        <button
          onClick={onSelect}
          title="Open details (Enter)"
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-indigo-600"
        >
          <ExternalLink className="w-3 h-3" />
        </button>
      </div>

      <div className="p-3 pl-3.5 pb-2.5 flex flex-col gap-2">
        {/* Band 1: Key + RAG Dot + Priority Glyph + Critical Path Diamond */}
        <div className="flex items-center justify-between gap-2 pr-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${RAG_DOT[health]}`} title={`Health: ${health}`} />
            <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">{task.taskKey}</span>
            {showProjectCode && project && (
              <span className="text-[9px] px-1 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-medium">
                {project.code}
              </span>
            )}
            {isCriticalPath && !isDone && (
              <span title="On critical path / blocks downstream">
                <Diamond className="w-2.5 h-2.5 text-rose-500 fill-rose-500/20 shrink-0" />
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 group-hover:opacity-0 transition-opacity">
            {isAged && (
              <span title={`Aged ${ageDays}d since update`} className="w-1.5 h-1.5 rounded-full bg-amber-500" />
            )}
            <PriorityGlyph priority={task.priority} />
          </div>
        </div>

        {/* Band 2: Clean 2-line Title */}
        <p className="text-[13px] font-medium leading-[1.35] line-clamp-2 text-[var(--text)]">
          {task.title}
        </p>

        {/* Directional Blocker Pill & Capped Labels (max 2 + +N) */}
        {(firstBlocker || task.blockingIds.length > 0 || visibleLabels.length > 0 || task.reviewStatus !== 'none') && (
          <div className="flex flex-wrap items-center gap-1">
            {firstBlocker && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                <Lock className="w-2.5 h-2.5" />
                Blocked · {firstBlocker.taskKey}
              </span>
            )}
            {!firstBlocker && task.blockingIds.length > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                <Link2 className="w-2.5 h-2.5" />
                Blocks {task.blockingIds.length}
              </span>
            )}
            {task.reviewStatus !== 'none' && (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                  task.reviewStatus === 'approved'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : task.reviewStatus === 'rejected'
                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                }`}
              >
                <ShieldCheck className="w-2.5 h-2.5" />
                {task.reviewStatus}
              </span>
            )}
            {visibleLabels.map((l) => (
              <span
                key={l}
                className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300"
              >
                {l}
              </span>
            ))}
            {extraLabelCount > 0 && (
              <span className="px-1 py-0.5 text-[10px] font-mono text-[var(--text-muted)]">+{extraLabelCount}</span>
            )}
          </div>
        )}

        {/* Band 3: Single-line Signal Footer */}
        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
          <div className="flex items-center gap-2.5 tabular-nums">
            <span className={`flex items-center gap-1 ${overdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}`}>
              <Calendar className="w-3 h-3" /> {formatShortDate(task.dueDate)}
            </span>
            {task.subtasks.length > 0 && (
              <span className="flex items-center gap-1">
                <CheckSquare className="w-3 h-3" /> {doneSubs}/{task.subtasks.length}
              </span>
            )}
          </div>
          {assignee ? (
            <span
              title={`${assignee.fullName} · ${task.loggedHours}h / ${task.estimateHours}h (${effortPct}%)`}
              className={`w-5 h-5 rounded-full ${assignee.avatarColor} text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-white dark:ring-[#121722]`}
            >
              {assignee.initials}
            </span>
          ) : (
            <span className="w-5 h-5 rounded-full border border-dashed border-slate-300 dark:border-slate-700 text-[9px] flex items-center justify-center" title="Unassigned">
              ?
            </span>
          )}
        </div>
      </div>

      {/* Ultra-thin 2px bottom Effort Burn Spark-Bar */}
      <div
        title={`Effort burn: ${task.loggedHours}h logged / ${task.estimateHours}h est (${effortPct}%)`}
        className="h-[2px] w-full bg-slate-100 dark:bg-slate-800"
      >
        <div
          className={`h-full transition-all ${
            effortPct >= 100 ? 'bg-rose-500' : effortPct >= 80 ? 'bg-amber-500' : 'bg-indigo-500'
          }`}
          style={{ width: `${effortPct}%` }}
        />
      </div>
    </div>
  );
}

export function ProjectKanban({
  selectedProjectId,
  onSelectProject,
  onSelectTask,
  onOpenNewTask,
  onNavigateView,
  mode = 'project',
}: {
  selectedProjectId: string;
  onSelectProject: (projectId: string) => void;
  onSelectTask: (taskId: string) => void;
  onOpenNewTask: (projectId: string, columnId?: string) => void;
  onNavigateView?: (view: ViewKey) => void;
  mode?: 'project' | 'cross-project';
}) {
  const {
    state,
    currentUser,
    visibleProjects,
    visibleTasks,
    visibleUsers,
    can,
    moveTask,
    updateTask,
    addColumn,
    updateColumn,
    deleteColumn,
    notify,
  } = usePlanner();

  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [collapsedCols, setCollapsedCols] = useState<Record<string, boolean>>({});
  const [collapsedLanes, setCollapsedLanes] = useState<Record<string, boolean>>({});
  const [density, setDensity] = useState<DensityKey>('comfortable');
  const [lens, setLens] = useState<LensKey>('all');
  const [preset, setPreset] = useState<PresetKey>('all_active');
  const [myFocus, setMyFocus] = useState(false);
  const [groupBy, setGroupBy] = useState<SwimlaneGroupKey>('portfolio');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [showColModal, setShowColModal] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColWip, setNewColWip] = useState('');
  const [newColReview, setNewColReview] = useState(false);

  const activeProject = visibleProjects.find((p) => p.id === selectedProjectId) ?? visibleProjects[0];
  const activeBoard = activeProject ? state.boards.find((b) => b.projectId === activeProject.id) : undefined;

  const doneColIds = useMemo(() => {
    const s = new Set<string>();
    state.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => s.add(c.id)));
    return s;
  }, [state.boards]);

  const canConfigureBoard =
    activeProject && activeBoard
      ? can('board:configure', {
          orgId: activeProject.organizationId,
          portfolioId: activeProject.portfolioId,
          projectId: activeProject.id,
          boardId: activeBoard.id,
        }).allowed
      : false;

  const canMoveOnProject = (task: Task) => {
    const p = state.projects.find((pr) => pr.id === task.projectId);
    return can('task:move', {
      orgId: task.organizationId,
      portfolioId: p?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.id,
    }).allowed;
  };

  const canEditOnProject = (task: Task) => {
    const p = state.projects.find((pr) => pr.id === task.projectId);
    return can('task:edit', {
      orgId: task.organizationId,
      portfolioId: p?.portfolioId,
      projectId: task.projectId,
      boardId: task.boardId,
      taskId: task.id,
    }).allowed;
  };

  const scopedTasks = useMemo(
    () => (mode === 'project' && activeProject ? visibleTasks.filter((t) => t.projectId === activeProject.id) : visibleTasks),
    [visibleTasks, mode, activeProject],
  );

  // Live preset counts
  const presetCounts = useMemo(
    () => ({
      all_active: scopedTasks.filter((t) => !doneColIds.has(t.columnId)).length,
      exec_risks: scopedTasks.filter((t) => t.priority === 'critical' || t.blockedByIds.length > 0).length,
      awaiting_review: scopedTasks.filter((t) => t.reviewStatus === 'pending').length,
      overdue: scopedTasks.filter((t) => isOverdue(t.dueDate, doneColIds.has(t.columnId))).length,
    }),
    [scopedTasks, doneColIds],
  );

  const filteredTasks = useMemo(() => {
    return scopedTasks.filter((t) => {
      if (myFocus && t.assigneeId !== currentUser.id && t.reviewStatus !== 'pending') return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (assigneeFilter !== 'all' && t.assigneeId !== assigneeFilter) return false;
      if (preset === 'exec_risks' && t.priority !== 'critical' && t.blockedByIds.length === 0) return false;
      if (preset === 'awaiting_review' && t.reviewStatus !== 'pending') return false;
      if (preset === 'overdue' && !isOverdue(t.dueDate, doneColIds.has(t.columnId))) return false;
      if (lens === 'blocked' && t.blockedByIds.length === 0 && t.blockingIds.length === 0) return false;
      if (lens === 'critical_path' && t.priority !== 'critical' && t.blockingIds.length === 0) return false;
      return true;
    });
  }, [scopedTasks, myFocus, currentUser.id, priorityFilter, assigneeFilter, preset, lens, doneColIds]);

  const hasActiveFilters = myFocus || priorityFilter !== 'all' || assigneeFilter !== 'all' || preset !== 'all_active' || lens !== 'all';

  // Hover-activated dependency spotlight map
  const hoveredTask = useMemo(
    () => (hoveredTaskId ? visibleTasks.find((t) => t.id === hoveredTaskId) : undefined),
    [hoveredTaskId, visibleTasks],
  );
  const spotlightActive = Boolean(hoveredTask && (hoveredTask.blockedByIds.length > 0 || hoveredTask.blockingIds.length > 0));

  const getSpotlight = (task: Task): { state: 'none' | 'self' | 'upstream' | 'downstream' | 'dimmed'; badge?: string } => {
    if (!spotlightActive || !hoveredTask) return { state: 'none' };
    if (task.id === hoveredTask.id) return { state: 'self' };
    if (hoveredTask.blockedByIds.includes(task.id)) return { state: 'upstream', badge: '← Blocks hovered' };
    if (hoveredTask.blockingIds.includes(task.id)) return { state: 'downstream', badge: '→ Blocked by hovered' };
    return { state: 'dimmed' };
  };

  // Swimlanes for Cross-Project view with executive rollup metrics
  const swimlanes = useMemo(() => {
    if (mode !== 'cross-project') return [];
    const map = new Map<string, { id: string; label: string; sublabel?: string; tasks: Task[]; budgetInr: number }>();

    filteredTasks.forEach((t) => {
      const p = state.projects.find((pr) => pr.id === t.projectId);
      let id = 'other';
      let label = 'Other';
      let sublabel: string | undefined;
      let budgetInr = 0;

      if (groupBy === 'portfolio') {
        const pf = state.portfolios.find((x) => x.id === p?.portfolioId);
        id = pf?.id ?? 'pf-other';
        label = pf ? `${pf.code} · ${pf.name}` : 'Unassigned Portfolio';
        sublabel = pf?.description;
        budgetInr = pf?.budgetInr ?? 0;
      } else if (groupBy === 'owner') {
        const u = state.users.find((x) => x.id === t.assigneeId);
        id = u?.id ?? 'unassigned';
        label = u ? u.fullName : 'Unassigned';
        sublabel = u?.title;
      } else if (groupBy === 'due_week') {
        label = getDueWeekBucket(t.dueDate);
        id = label;
      } else {
        label = t.blockedByIds.length > 0 ? 'Blocked by Dependencies' : t.blockingIds.length > 0 ? 'Blocking Others' : 'Unblocked Flow';
        id = label;
      }

      const lane = map.get(id) ?? { id, label, sublabel, tasks: [], budgetInr };
      lane.tasks.push(t);
      map.set(id, lane);
    });

    return Array.from(map.values()).filter((l) => l.tasks.length > 0 || Boolean(draggingTaskId));
  }, [mode, filteredTasks, groupBy, state.projects, state.portfolios, state.users, draggingTaskId]);

  if (!activeProject && mode === 'project') {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-xs text-[var(--text-muted)]">
        <Lock className="w-6 h-6 mx-auto mb-2" />
        No projects are assigned to your current RBAC scope.
      </div>
    );
  }

  const orderedCols = activeBoard ? activeBoard.columns.slice().sort((a, b) => a.position - b.position) : [];

  return (
    <div className="space-y-3">
      {/* Row 1: Compact Title + Project Switcher + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold tracking-tight">
            {mode === 'cross-project' ? 'Executive Swimlanes' : activeProject?.name}
          </h1>
          {mode === 'project' && activeProject && (
            <select
              value={activeProject.id}
              onChange={(e) => onSelectProject(e.target.value)}
              className="text-xs px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--surface)] font-medium"
            >
              {visibleProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name}
                </option>
              ))}
            </select>
          )}
          {spotlightActive && (
            <span className="inline-flex items-center gap-1.5 text-[10px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 animate-pulse">
              <Sparkles className="w-3 h-3" /> Dependency spotlight active ({hoveredTask?.taskKey})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {mode === 'project' && canConfigureBoard && (
            <button
              onClick={() => setShowColModal(true)}
              className="px-2.5 py-1 text-xs rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-muted)] flex items-center gap-1"
            >
              <Settings2 className="w-3.5 h-3.5" /> Columns & WIP
            </button>
          )}
          {activeProject &&
            can('task:create', {
              orgId: activeProject.organizationId,
              portfolioId: activeProject.portfolioId,
              projectId: activeProject.id,
            }).allowed && (
              <button
                onClick={() => onOpenNewTask(activeProject.id)}
                className="px-3 py-1 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1 shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" /> Task
              </button>
            )}
        </div>
      </div>

      {/* Row 2: UNIFIED SINGLE-ROW COMMAND TOOLBAR (44px) */}
      <div className="min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-[var(--surface)]/90 backdrop-blur-md flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* View Switcher */}
          {onNavigateView && (
            <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg)] p-0.5 mr-1">
              {[
                { key: 'project-kanban' as ViewKey, label: 'Board', icon: LayoutGrid },
                { key: 'cross-project' as ViewKey, label: 'Swimlanes', icon: Layers },
                { key: 'timeline' as ViewKey, label: 'Gantt', icon: Calendar },
                { key: 'dashboard' as ViewKey, label: 'List', icon: List },
              ].map((v) => {
                const Icon = v.icon;
                const active = (mode === 'project' && v.key === 'project-kanban') || (mode === 'cross-project' && v.key === 'cross-project');
                return (
                  <button
                    key={v.key}
                    onClick={() => onNavigateView(v.key)}
                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors ${
                      active ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Icon className="w-3 h-3" /> {v.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* 1-Click My Focus Toggle */}
          <button
            onClick={() => setMyFocus((s) => !s)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
              myFocus
                ? 'bg-indigo-600/10 border-indigo-500/40 text-indigo-700 dark:text-indigo-300'
                : 'border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-muted)]'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${myFocus ? 'bg-indigo-500 animate-pulse' : 'bg-slate-400'}`} />
            My Focus
          </button>

          {/* Saved Filter Presets */}
          <div className="hidden xl:flex items-center gap-1 ml-1">
            {(
              [
                ['all_active', 'All Active'],
                ['exec_risks', 'Exec Risks'],
                ['awaiting_review', 'Review'],
                ['overdue', 'Overdue'],
              ] as [PresetKey, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setPreset(k)}
                className={`px-2 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  preset === k
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text)]'
                }`}
              >
                {label}
                <span className="ml-1 font-mono text-[10px] opacity-70 tabular-nums">{presetCounts[k]}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Right Controls: Lens + GroupBy + Density + Filters */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Critical Path / Blocked Lens */}
          <div className="inline-flex rounded-md bg-[var(--bg)] p-0.5 border border-[var(--border)]">
            {(
              [
                ['all', 'All'],
                ['blocked', 'Blocked'],
                ['critical_path', 'Critical Path'],
              ] as [LensKey, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setLens(k)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                  lens === k ? 'bg-indigo-600 text-white shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'cross-project' && (
            <select
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as SwimlaneGroupKey)}
              className="text-[11px] px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg)]"
            >
              <option value="portfolio">Group: Initiative</option>
              <option value="owner">Group: Owner</option>
              <option value="due_week">Group: Due Week</option>
              <option value="blocker">Group: Blocker</option>
            </select>
          )}

          {/* Density Toggle */}
          <button
            onClick={() => setDensity((d) => (d === 'comfortable' ? 'compact' : 'comfortable'))}
            title="Toggle Comfortable / Compact density"
            className="text-[11px] px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-muted)] capitalize"
          >
            {density}
          </button>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="text-[11px] px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg)]"
          >
            <option value="all">Priority</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="text-[11px] px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg)] max-w-[110px]"
          >
            <option value="all">Assignee</option>
            {visibleUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.fullName.split(' ')[0]}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              onClick={() => {
                setMyFocus(false);
                setPriorityFilter('all');
                setAssigneeFilter('all');
                setPreset('all_active');
                setLens('all');
              }}
              className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 px-1"
            >
              <RotateCcw className="w-3 h-3" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* MODE 1: PROJECT KANBAN — Segmented WIP Gauge, Aging Alerts, Collapsible Vertical Rails */}
      {mode === 'project' && activeBoard && (
        <div className="relative">
          {/* Quick column jump pills */}
          <div className="flex items-center gap-1.5 mb-2 text-[10px] text-[var(--text-muted)] overflow-x-auto pb-0.5">
            <span className="font-mono uppercase tracking-wider shrink-0">{orderedCols.length} stages:</span>
            {orderedCols.map((c) => {
              const cnt = filteredTasks.filter((t) => t.columnId === c.id).length;
              return (
                <button
                  key={c.id}
                  onClick={() => setCollapsedCols((prev) => ({ ...prev, [c.id]: !prev[c.id] }))}
                  className={`px-1.5 py-0.5 rounded border transition-colors shrink-0 ${
                    collapsedCols[c.id]
                      ? 'border-dashed border-[var(--border)] opacity-60'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                  title={collapsedCols[c.id] ? 'Expand column' : 'Collapse column into vertical rail'}
                >
                  {c.name} <span className="font-mono tabular-nums">{cnt}</span>
                </button>
              );
            })}
            <span className="ml-auto hidden sm:inline opacity-75">Tip: hover card with blockers to spotlight dependencies</span>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-5 items-start">
            {orderedCols.map((col, colIdx) => {
              const colTasks = filteredTasks
                .filter((t) => t.columnId === col.id)
                .sort((a, b) => compareRanks(a.positionRank, b.positionRank));
              const isCollapsed = Boolean(collapsedCols[col.id]);
              const wipRatio = col.wipLimit && col.wipLimit > 0 ? colTasks.length / col.wipLimit : 0;
              const wipExceeded = col.wipLimit !== null && colTasks.length > col.wipLimit;
              const wipWarn = col.wipLimit !== null && !wipExceeded && wipRatio >= 0.8;
              const agedCount = col.isDoneColumn ? 0 : colTasks.filter((t) => daysSince(t.updatedAt) >= 7).length;
              const nextCol = orderedCols[colIdx + 1];

              const handleDropOnCol = () => {
                if (draggingTaskId) {
                  const lastRank = colTasks[colTasks.length - 1]?.positionRank ?? null;
                  moveTask(draggingTaskId, col.id, lastRank, null);
                  setDraggingTaskId(null);
                }
              };

              // Collapsed vertical rail (still a valid drop target!)
              if (isCollapsed) {
                return (
                  <div
                    key={col.id}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={handleDropOnCol}
                    onClick={() => setCollapsedCols((p) => ({ ...p, [col.id]: false }))}
                    title={`Expand ${col.name} (drop cards here to move)`}
                    className={`w-9 shrink-0 min-h-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:border-indigo-400/50 flex flex-col items-center py-3 gap-3 cursor-pointer transition-colors ${
                      draggingTaskId ? 'ring-1 ring-dashed ring-indigo-500/40' : ''
                    }`}
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span className="font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)]">
                      {colTasks.length}
                    </span>
                    <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-semibold tracking-wide text-slate-500">
                      {col.name}
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={col.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDropOnCol}
                  className={`group/col w-[288px] shrink-0 rounded-xl border transition-colors ${
                    wipExceeded
                      ? 'border-rose-500/40 bg-rose-500/[0.03]'
                      : draggingTaskId
                        ? 'border-indigo-500/30 bg-indigo-500/[0.02]'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-100/60 dark:bg-[#0e131d]'
                  } flex flex-col min-h-[460px]`}
                >
                  {/* Column Header + 3-state WIP Gauge */}
                  <div
                    className={`p-2.5 pb-2 rounded-t-xl border-b border-slate-200/60 dark:border-slate-800/80 ${
                      wipExceeded ? 'bg-rose-500/[0.06]' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${COL_DOT[col.color] ?? 'bg-indigo-500'}`} />
                        <span className="text-xs font-semibold truncate">{col.name}</span>
                        {col.isReviewGate && (
                          <span title="Requires independent reviewer approval (SoD)">
                            <ShieldCheck className="w-3 h-3 text-amber-500 shrink-0" />
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {agedCount > 0 && (
                          <span
                            title={`${agedCount} task(s) untouched for 7+ days`}
                            className="inline-flex items-center gap-0.5 text-[10px] font-mono tabular-nums text-amber-600 dark:text-amber-400"
                          >
                            <Clock className="w-2.5 h-2.5" /> {agedCount}d+
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full flex items-center gap-1 ${
                            wipExceeded
                              ? 'bg-rose-500 text-white font-semibold'
                              : wipWarn
                                ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300 font-semibold'
                                : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]'
                          }`}
                        >
                          {wipExceeded && <AlertTriangle className="w-2.5 h-2.5" />}
                          {colTasks.length}
                          {col.wipLimit !== null ? `/${col.wipLimit}` : ''}
                        </span>
                        <button
                          onClick={() => setCollapsedCols((p) => ({ ...p, [col.id]: true }))}
                          title="Collapse column"
                          className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface)]"
                        >
                          <ChevronLeft className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Segmented WIP Gauge Bar */}
                    {col.wipLimit !== null && (
                      <div className="mt-2 h-[3px] w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            wipExceeded ? 'bg-rose-500' : wipWarn ? 'bg-amber-500' : 'bg-slate-400 dark:bg-slate-600'
                          }`}
                          style={{ width: `${Math.min(100, wipRatio * 100)}%` }}
                        />
                      </div>
                    )}
                    <p className="text-[10px] text-[var(--text-muted)] mt-1 truncate" title={col.policyNote}>
                      {col.policyNote}
                    </p>
                  </div>

                  {/* Cards stack */}
                  <div className="p-2 flex flex-col gap-2 flex-1">
                    {colTasks.map((task, idx) => {
                      const sp = getSpotlight(task);
                      return (
                        <div
                          key={task.id}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.stopPropagation();
                            if (draggingTaskId && draggingTaskId !== task.id) {
                              const prevRank = idx > 0 ? colTasks[idx - 1].positionRank : null;
                              moveTask(draggingTaskId, col.id, prevRank, task.positionRank);
                              setDraggingTaskId(null);
                            }
                          }}
                        >
                          <KanbanCard
                            task={task}
                            project={activeProject}
                            isDone={col.isDoneColumn}
                            density={density}
                            spotlightState={sp.state}
                            spotlightBadge={sp.badge}
                            canEdit={canEditOnProject(task)}
                            canMove={canMoveOnProject(task)}
                            currentUserId={currentUser.id}
                            allTasks={state.tasks}
                            onHoverStart={() => setHoveredTaskId(task.id)}
                            onHoverEnd={() => setHoveredTaskId((prev) => (prev === task.id ? null : prev))}
                            onDragStart={() => setDraggingTaskId(task.id)}
                            onDragEnd={() => setDraggingTaskId(null)}
                            onSelect={() => onSelectTask(task.id)}
                            onClaim={() => {
                              updateTask(task.id, { assigneeId: currentUser.id });
                              notify(`Assigned ${task.taskKey} to you`, 'success');
                            }}
                            onAdvance={
                              nextCol
                                ? () => {
                                    moveTask(task.id, nextCol.id, null, null);
                                    notify(`Moved ${task.taskKey} → ${nextCol.name}`, 'success');
                                  }
                                : undefined
                            }
                          />
                        </div>
                      );
                    })}

                    {/* Ghost Inline Add Card CTA (visible on column hover) */}
                    {activeProject &&
                      can('task:create', {
                        orgId: activeProject.organizationId,
                        portfolioId: activeProject.portfolioId,
                        projectId: activeProject.id,
                      }).allowed && (
                        <button
                          onClick={() => onOpenNewTask(activeProject.id, col.id)}
                          className="mt-auto opacity-0 group-hover/col:opacity-100 focus:opacity-100 transition-opacity text-[11px] text-[var(--text-muted)] hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1 px-2 py-1.5 rounded-md hover:bg-[var(--surface)]"
                        >
                          <Plus className="w-3 h-3" /> Add card
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODE 2: COLLAPSIBLE EXECUTIVE SWIMLANES with Rolled-Up Telemetry */}
      {mode === 'cross-project' && (
        <div className="space-y-3">
          {swimlanes.map((lane) => {
            const isCollapsed = Boolean(collapsedLanes[lane.id]);
            const laneOverdue = lane.tasks.filter((t) => isOverdue(t.dueDate, doneColIds.has(t.columnId))).length;
            const laneHours = lane.tasks.reduce((a, t) => a + t.estimateHours, 0);
            const laneLogged = lane.tasks.reduce((a, t) => a + t.loggedHours, 0);
            const laneBlocked = lane.tasks.filter((t) => t.blockedByIds.length > 0).length;

            return (
              <div
                key={lane.id}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-[var(--surface)] overflow-hidden"
              >
                {/* Sticky Collapsible Swimlane Header */}
                <button
                  onClick={() => setCollapsedLanes((p) => ({ ...p, [lane.id]: !p[lane.id] }))}
                  className="w-full sticky left-0 z-20 flex flex-wrap items-center justify-between gap-2 min-h-[40px] px-3.5 py-2 bg-slate-50/95 dark:bg-[#0f141e]/95 backdrop-blur-sm border-b border-slate-200/70 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    )}
                    <span className="text-xs font-semibold truncate">{lane.label}</span>
                    {lane.sublabel && (
                      <span className="hidden lg:inline text-[11px] text-[var(--text-muted)] truncate max-w-[260px]">
                        · {lane.sublabel}
                      </span>
                    )}
                  </div>

                  {/* Executive Rollup Strip */}
                  <div className="flex items-center divide-x divide-slate-200 dark:divide-slate-700 font-mono text-[11px] tabular-nums">
                    <span className="px-2.5 text-[var(--text-muted)]">{lane.tasks.length} items</span>
                    <span className="px-2.5 text-[var(--text-muted)]">
                      {laneLogged}h / {laneHours}h
                    </span>
                    {lane.budgetInr > 0 && (
                      <span className="px-2.5 font-semibold text-[var(--text)]">{formatINR(lane.budgetInr)}</span>
                    )}
                    {laneBlocked > 0 && (
                      <span className="px-2.5">
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-700 dark:text-amber-300">
                          {laneBlocked} blocked
                        </span>
                      </span>
                    )}
                    {laneOverdue > 0 && (
                      <span className="px-2.5">
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/15 text-rose-600 dark:text-rose-400 font-semibold">
                          {laneOverdue} overdue
                        </span>
                      </span>
                    )}
                  </div>
                </button>

                {!isCollapsed && (
                  <div
                    className={`p-3 ${
                      density === 'compact'
                        ? 'flex flex-col gap-1.5'
                        : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5'
                    }`}
                  >
                    {lane.tasks.map((task) => {
                      const proj = state.projects.find((p) => p.id === task.projectId);
                      const sp = getSpotlight(task);
                      return (
                        <KanbanCard
                          key={task.id}
                          task={task}
                          project={proj}
                          isDone={doneColIds.has(task.columnId)}
                          showProjectCode
                          density={density}
                          spotlightState={sp.state}
                          spotlightBadge={sp.badge}
                          canEdit={canEditOnProject(task)}
                          canMove={false}
                          currentUserId={currentUser.id}
                          allTasks={state.tasks}
                          onHoverStart={() => setHoveredTaskId(task.id)}
                          onHoverEnd={() => setHoveredTaskId((prev) => (prev === task.id ? null : prev))}
                          onSelect={() => onSelectTask(task.id)}
                          onClaim={() => {
                            updateTask(task.id, { assigneeId: currentUser.id });
                            notify(`Assigned ${task.taskKey} to you`, 'success');
                          }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {swimlanes.length === 0 && (
            <div className="rounded-xl border border-dashed border-[var(--border)] py-12 text-center text-xs text-[var(--text-muted)]">
              No items match your active filters or lens.
            </div>
          )}
        </div>
      )}

      {/* Column & WIP Configurator Modal */}
      {showColModal && activeBoard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onClick={() => setShowColModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold">Customize Columns & WIP Limits</h3>
              <button onClick={() => setShowColModal(false)} className="p-1 rounded hover:bg-[var(--surface-muted)]">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 max-h-[55vh] overflow-y-auto text-xs">
              {activeBoard.columns.map((col) => (
                <div key={col.id} className="flex items-center gap-2 rounded-lg border border-[var(--border)] p-2">
                  <input
                    value={col.name}
                    onChange={(e) => updateColumn(activeBoard.id, col.id, { name: e.target.value })}
                    className="flex-1 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] text-xs font-medium"
                  />
                  <label className="flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                    WIP
                    <input
                      type="number"
                      min={0}
                      placeholder="∞"
                      value={col.wipLimit ?? ''}
                      onChange={(e) =>
                        updateColumn(activeBoard.id, col.id, {
                          wipLimit: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-12 px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--bg)] text-center tabular-nums"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10px] text-[var(--text-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={col.isReviewGate}
                      onChange={(e) => updateColumn(activeBoard.id, col.id, { isReviewGate: e.target.checked })}
                    />
                    Gate
                  </label>
                  <button
                    onClick={() => deleteColumn(activeBoard.id, col.id)}
                    className="p-1 text-[var(--text-muted)] hover:text-rose-500"
                    title="Delete empty column"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <div className="pt-3 mt-3 border-t border-[var(--border)]">
                <div className="text-[11px] font-semibold mb-2">Add New Column</div>
                <div className="flex items-center gap-2">
                  <input
                    value={newColName}
                    onChange={(e) => setNewColName(e.target.value)}
                    placeholder="e.g., Security QA"
                    className="flex-1 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]"
                  />
                  <input
                    type="number"
                    min={1}
                    value={newColWip}
                    onChange={(e) => setNewColWip(e.target.value)}
                    placeholder="WIP"
                    className="w-16 px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]"
                  />
                  <label className="flex items-center gap-1 text-[10px]">
                    <input type="checkbox" checked={newColReview} onChange={(e) => setNewColReview(e.target.checked)} />
                    Review
                  </label>
                  <button
                    onClick={() => {
                      if (!newColName.trim()) return;
                      addColumn(activeBoard.id, newColName.trim(), newColWip ? Number(newColWip) : null, newColReview);
                      setNewColName('');
                      setNewColWip('');
                      setNewColReview(false);
                    }}
                    className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
