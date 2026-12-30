'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Columns3,
  FolderKanban,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { formatDMY, formatINR, isOverdue } from '@/lib/format';
import { usePlanner } from '@/lib/store';
import type { HealthStatus, Priority, ProjectStatus } from '@/lib/types';

const STATUS_META: Record<ProjectStatus, { label: string; badge: string }> = {
  on_track: { label: 'On Track', badge: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/20' },
  at_risk: { label: 'At Risk', badge: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20' },
  off_track: { label: 'Off Track', badge: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20' },
  on_hold: { label: 'On Hold', badge: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/20' },
};

const HEALTH_DOT: Record<HealthStatus, string> = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-rose-500',
};

const PRIORITY_META: Record<Priority, string> = {
  critical: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20',
  high: 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20',
  medium: 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20',
  low: 'text-slate-600 dark:text-slate-400 bg-slate-500/10 border-slate-500/20',
};

export function PortfolioDashboard({
  globalSearch,
  onOpenBoard,
}: {
  globalSearch: string;
  onOpenBoard: (projectId: string) => void;
}) {
  const {
    state,
    currentUser,
    visibleProjects,
    visibleTasks,
    visibleUsers,
    visibleRisks,
    getProjectCompletion,
    can,
    createProject,
    updateProjectStatus,
    toggleArchiveProject,
    deleteProject,
    createPortfolio,
    deletePortfolio,
  } = usePlanner();

  const [showCreatePf, setShowCreatePf] = useState(false);
  const [pfCode, setPfCode] = useState('');
  const [pfName, setPfName] = useState('');
  const [pfDesc, setPfDesc] = useState('');
  const [pfBudget, setPfBudget] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  // Column picker state (saved as view pref)
  const [showColPicker, setShowColPicker] = useState(false);
  const [visibleCols, setVisibleCols] = useState({
    owner: true,
    status: true,
    priority: true,
    dates: true,
    budget: true,
    progress: true,
    tags: true,
  });

  // Accessible typed-confirmation delete dialogs (no window.confirm)
  const [deleteTargetProject, setDeleteTargetProject] = useState<{ id: string; code: string; name: string } | null>(null);
  const [deleteTargetPf, setDeleteTargetPf] = useState<{ id: string; code: string; name: string } | null>(null);

  const [ownerFilter, setOwnerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [localSearch, setLocalSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state (no fake prefilled sample values)
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newPortfolio, setNewPortfolio] = useState(state.portfolios[0]?.id ?? '');
  const [newOwner, setNewOwner] = useState('');
  const [newPriority, setNewPriority] = useState<Priority>('medium');
  const [newBudget, setNewBudget] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newTarget, setNewTarget] = useState('');
  const [newTags, setNewTags] = useState('');

  const allTags = useMemo(() => {
    const s = new Set<string>();
    visibleProjects.forEach((p) => p.tags.forEach((t) => s.add(t)));
    return Array.from(s).sort();
  }, [visibleProjects]);

  const activeProjects = visibleProjects.filter((p) => !p.isArchived);
  const doneColIds = useMemo(() => {
    const s = new Set<string>();
    state.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => s.add(c.id)));
    return s;
  }, [state.boards]);

  const overdueTaskCount = visibleTasks.filter((t) => isOverdue(t.dueDate, doneColIds.has(t.columnId))).length;
  const atRiskCount = activeProjects.filter((p) => p.status === 'at_risk' || p.status === 'off_track').length;

  const avgUtilization = useMemo(() => {
    if (!state.resources.length) return 0;
    const cap = state.resources.reduce((acc, r) => acc + r.weeklyCapacityHours, 0);
    const alloc = state.resources.reduce((acc, r) => acc + r.allocatedHours, 0);
    return cap > 0 ? Math.round((alloc / cap) * 100) : 0;
  }, [state.resources]);

  const totalBudget = activeProjects.reduce((a, p) => a + p.budgetInr, 0);
  const totalActual = activeProjects.reduce((a, p) => a + p.actualSpendInr, 0);

  const rolledUpRisks = visibleRisks.filter(
    (r) => r.rollsUpToPortfolio && r.status !== 'closed' && (r.severity === 'critical' || r.severity === 'high'),
  );

  const filtered = useMemo(() => {
    const q = (globalSearch || localSearch).trim().toLowerCase();
    return visibleProjects.filter((p) => {
      if (!showArchived && p.isArchived) return false;
      if (ownerFilter !== 'all' && p.ownerId !== ownerFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && p.priority !== priorityFilter) return false;
      if (tagFilter !== 'all' && !p.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${p.code} ${p.name} ${p.description} ${p.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [visibleProjects, showArchived, ownerFilter, statusFilter, priorityFilter, tagFilter, globalSearch, localSearch]);

  const canCreate = can('portfolio:create_project', {
    orgId: state.organization.id,
    portfolioId: state.portfolios[0]?.id,
  }).allowed;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newCode.trim() || !newStart || !newTarget) {
      setCreateError('Please fill in project name, code, start date, and target date.');
      return;
    }
    if (newTarget < newStart) {
      setCreateError('Target date cannot be earlier than start date.');
      return;
    }
    setCreateError(null);
    const ok = createProject({
      portfolioId: newPortfolio || state.portfolios[0]?.id || '',
      code: newCode.trim(),
      name: newName.trim(),
      description: '',
      ownerId: newOwner || currentUser.id,
      priority: newPriority,
      startDate: newStart,
      targetDate: newTarget,
      budgetInr: Math.max(0, Number(newBudget) || 0),
      tags: newTags.split(',').map((t) => t.trim()).filter(Boolean),
    });
    if (ok) {
      setNewName('');
      setNewCode('');
      setNewBudget('');
      setNewStart('');
      setNewTarget('');
      setNewTags('');
      setShowCreate(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Portfolio Overview</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Showing {visibleProjects.length} of {state.projects.length} org projects permitted for{' '}
            <span className="font-medium text-[var(--text)]">{currentUser.fullName}</span>
            {visibleProjects.length < state.projects.length && (
              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20">
                RBAC Scoped ({state.projects.length - visibleProjects.length} hidden)
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowArchived((s) => !s)}
            className="px-2.5 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-muted)] flex items-center gap-1.5"
          >
            <Archive className="w-3.5 h-3.5" />
            {showArchived ? 'Hide Archived' : 'Show Archived'}
          </button>
          {canCreate && (
            <button
              onClick={() => setShowCreate(true)}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1.5 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" /> New Project
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Strip (compact so 4+ project rows show cleanly on 1920x800) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Active Projects</div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-lg font-semibold tabular-nums">{activeProjects.length}</span>
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                {activeProjects.filter((p) => p.status === 'on_track').length} on track · {formatINR(totalActual)}/{formatINR(totalBudget)}
              </span>
            </div>
          </div>
          <Activity className="w-4 h-4 text-indigo-500 shrink-0" />
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Overdue Tasks</div>
            <div className="flex items-baseline gap-1.5">
              <span className={`text-lg font-semibold tabular-nums ${overdueTaskCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                {overdueTaskCount}
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">of {visibleTasks.length} visible</span>
            </div>
          </div>
          <Clock className="w-4 h-4 text-rose-500 shrink-0" />
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">At-Risk / Off-Track</div>
            <div className="flex items-baseline gap-1.5">
              <span className={`text-lg font-semibold tabular-nums ${atRiskCount > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                {atRiskCount}
              </span>
              <span className="text-[10px] text-[var(--text-muted)]">{rolledUpRisks.length} risks rolled up</span>
            </div>
          </div>
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 flex items-center justify-between gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-[11px] text-[var(--text-muted)]">Resource Utilization</div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-semibold tabular-nums">{avgUtilization}%</span>
              <div className="flex-1 h-1.5 rounded-full bg-[var(--surface-muted)] overflow-hidden">
                <div
                  className={`h-full rounded-full ${avgUtilization > 95 ? 'bg-rose-500' : avgUtilization > 80 ? 'bg-amber-500' : 'bg-indigo-500'}`}
                  style={{ width: `${Math.min(100, avgUtilization)}%` }}
                />
              </div>
            </div>
          </div>
          <Users className="w-4 h-4 text-sky-500 shrink-0" />
        </div>
      </div>

      {/* Compact Rolled-up Critical Blocker Banner */}
      {rolledUpRisks.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className="font-semibold text-amber-700 dark:text-amber-300 shrink-0">Blockers:</span>
            <span className="text-[var(--text)] truncate">
              {rolledUpRisks.map((r) => r.title).join(' · ')}
            </span>
          </div>
          <span className="text-[10px] font-mono text-amber-700 dark:text-amber-300 shrink-0">
            {rolledUpRisks.length} ACTIVE
          </span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Filter by code, name, or tag..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
          />
        </div>
        <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)]">
          <option value="all">All Owners</option>
          {visibleUsers.map((u) => (
            <option key={u.id} value={u.id}>{u.fullName}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)]">
          <option value="all">All Statuses</option>
          <option value="on_track">On Track</option>
          <option value="at_risk">At Risk</option>
          <option value="off_track">Off Track</option>
          <option value="on_hold">On Hold</option>
        </select>
        <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)]">
          <option value="all">All Priorities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)]">
          <option value="all">All Tags</option>
          {allTags.map((t) => (
            <option key={t} value={t}>#{t}</option>
          ))}
        </select>
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowColPicker((s) => !s)}
            aria-label="Choose table columns"
            className="px-2.5 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--bg)] hover:bg-[var(--surface-muted)] flex items-center gap-1"
          >
            <Columns3 className="w-3.5 h-3.5" /> Columns
          </button>
          {showColPicker && (
            <div className="absolute right-0 mt-1 w-40 rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-xl p-2 z-30 space-y-1 text-xs">
              {(Object.keys(visibleCols) as (keyof typeof visibleCols)[]).map((k) => (
                <label key={k} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[var(--surface-muted)] cursor-pointer capitalize">
                  <input
                    type="checkbox"
                    checked={visibleCols[k]}
                    onChange={() => setVisibleCols((prev) => ({ ...prev, [k]: !prev[k] }))}
                  />
                  {k === 'budget' ? 'Budget (INR)' : k}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* High-Density Portfolio Table (sticky header + non-wrapping names & budget) */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
        <div className="overflow-auto max-h-[52vh]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-[var(--surface-muted)]">
              <tr className="border-b border-[var(--border)] text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider whitespace-nowrap">
                <th className="py-2 px-3">Project</th>
                {visibleCols.owner && <th className="py-2 px-3">Owner</th>}
                {visibleCols.status && <th className="py-2 px-3">Status / Health</th>}
                {visibleCols.priority && <th className="py-2 px-3">Priority</th>}
                {visibleCols.dates && <th className="py-2 px-3">Dates (DD/MM/YYYY)</th>}
                {visibleCols.budget && <th className="py-2 px-3 text-right whitespace-nowrap">Actual / Budget (INR)</th>}
                {visibleCols.progress && <th className="py-2 px-3 w-32">% Complete</th>}
                {visibleCols.tags && <th className="py-2 px-3">Tags</th>}
                <th className="py-2 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filtered.map((p) => {
                const owner = state.users.find((u) => u.id === p.ownerId);
                const completion = getProjectCompletion(p.id);
                const burnPct = p.budgetInr > 0 ? Math.round((p.actualSpendInr / p.budgetInr) * 100) : 0;
                const canManage = can('project:manage', { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed;
                const canArchive = can('portfolio:archive_project', { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed;
                const canDeleteProj = can('project:delete', { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed;

                return (
                  <tr key={p.id} className={`hover:bg-[var(--surface-muted)]/50 transition-colors ${p.isArchived ? 'opacity-60' : ''}`}>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <button type="button" onClick={() => onOpenBoard(p.id)} className="text-left group">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] border border-[var(--border)] text-[var(--text-muted)]">
                            {p.code}
                          </span>
                          <span className="font-medium group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                            {p.name}
                          </span>
                        </div>
                      </button>
                    </td>
                    {visibleCols.owner && (
                      <td className="py-2 px-3 whitespace-nowrap">
                        {owner ? (
                          <div className="flex items-center gap-1.5">
                            <span className={`w-5 h-5 rounded-full ${owner.avatarColor} text-white text-[9px] font-semibold flex items-center justify-center shrink-0`}>
                              {owner.initials}
                            </span>
                            <span>{owner.fullName.split(' ')[0]}</span>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    {visibleCols.status && (
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            title={`Health: ${p.health.toUpperCase()}`}
                            className={`inline-block w-2 h-2 rounded-full ${HEALTH_DOT[p.health]}`}
                          />
                          {canManage ? (
                            <select
                              aria-label={`Status for ${p.name}`}
                              value={p.status}
                              onChange={(e) => updateProjectStatus(p.id, e.target.value as ProjectStatus)}
                              className={`text-[11px] font-medium px-2 py-0.5 rounded-full border cursor-pointer ${STATUS_META[p.status].badge}`}
                            >
                              <option value="on_track">On Track</option>
                              <option value="at_risk">At Risk</option>
                              <option value="off_track">Off Track</option>
                              <option value="on_hold">On Hold</option>
                            </select>
                          ) : (
                            <span className={`inline-flex text-[11px] font-medium px-2 py-0.5 rounded-full border ${STATUS_META[p.status].badge}`}>
                              {STATUS_META[p.status].label}
                            </span>
                          )}
                        </div>
                      </td>
                    )}
                    {visibleCols.priority && (
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className={`inline-flex text-[11px] font-medium px-1.5 py-0.5 rounded border capitalize ${PRIORITY_META[p.priority]}`}>
                          {p.priority}
                        </span>
                      </td>
                    )}
                    {visibleCols.dates && (
                      <td className="py-2 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)] tabular-nums">
                        {formatDMY(p.startDate)} → <span className="text-[var(--text)] font-medium">{formatDMY(p.targetDate)}</span>
                      </td>
                    )}
                    {visibleCols.budget && (
                      <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                        <span className="font-medium">{formatINR(p.actualSpendInr)}</span>
                        <span className="text-[10px] text-[var(--text-muted)]"> / {formatINR(p.budgetInr)} ({burnPct}%)</span>
                      </td>
                    )}
                    {visibleCols.progress && (
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-[var(--surface-muted)] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${completion >= 70 ? 'bg-emerald-500' : completion >= 35 ? 'bg-indigo-500' : 'bg-amber-500'}`}
                              style={{ width: `${completion}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-mono tabular-nums w-8 text-right">{completion}%</span>
                        </div>
                      </td>
                    )}
                    {visibleCols.tags && (
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="flex gap-1">
                          {p.tags.slice(0, 2).map((t) => (
                            <span key={t} className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--surface-muted)] text-[var(--text-muted)]">
                              #{t}
                            </span>
                          ))}
                        </div>
                      </td>
                    )}
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenBoard(p.id)}
                          aria-label={`Open Kanban board for ${p.name}`}
                          title="Open Kanban Board"
                          className="p-1.5 rounded hover:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                        >
                          <FolderKanban className="w-3.5 h-3.5" />
                        </button>
                        {canArchive && (
                          <button
                            type="button"
                            onClick={() => toggleArchiveProject(p.id)}
                            aria-label={p.isArchived ? `Restore ${p.name}` : `Archive ${p.name}`}
                            title={p.isArchived ? 'Restore Project' : 'Archive Project'}
                            className="p-1.5 rounded hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteProj && (
                          <button
                            type="button"
                            onClick={() => setDeleteTargetProject({ id: p.id, code: p.code, name: p.name })}
                            aria-label={`Delete project ${p.name}`}
                            title="Delete Project"
                            className="p-1.5 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-[var(--text-muted)]">
                    No visible projects match your current filters or RBAC scope.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Portfolio Rollup Mini Cards */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Portfolios</h2>
          {can('org:manage_settings', { orgId: state.organization.id }).allowed && (
            <button
              onClick={() => setShowCreatePf(true)}
              className="px-2 py-1 text-[11px] font-medium rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-muted)] flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> New Portfolio
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {state.portfolios.map((pf) => {
            const pfProjects = activeProjects.filter((p) => p.portfolioId === pf.id);
            if (pfProjects.length === 0 && currentUser.isGuest) return null;
            const spend = pfProjects.reduce((a, p) => a + p.actualSpendInr, 0);
            const avgComp = pfProjects.length
              ? Math.round(pfProjects.reduce((a, p) => a + getProjectCompletion(p.id), 0) / pfProjects.length)
              : 0;
            const canDeletePf = can('org:manage_settings', { orgId: state.organization.id }).allowed;
            return (
              <div key={pf.id} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-semibold">{pf.code}</span>
                    <h3 className="text-xs font-semibold truncate">{pf.name}</h3>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">{pf.description}</p>
                  <div className="mt-2 flex items-center gap-3 text-[11px] tabular-nums">
                    <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-emerald-500" /> {pfProjects.length} projects</span>
                    <span className="flex items-center gap-1"><TrendingUp className="w-3 h-3 text-indigo-500" /> {avgComp}% avg</span>
                    <span className="text-[var(--text-muted)]">{formatINR(spend)} / {formatINR(pf.budgetInr)}</span>
                  </div>
                </div>
                {canDeletePf && (
                  <button
                    type="button"
                    aria-label={`Delete portfolio ${pf.name}`}
                    onClick={() => setDeleteTargetPf({ id: pf.id, code: pf.code, name: pf.name })}
                    title="Delete Portfolio"
                    className="p-1.5 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Create Portfolio Modal */}
      {showCreatePf && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4" onClick={() => setShowCreatePf(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!pfCode.trim() || !pfName.trim()) return;
              const ok = createPortfolio(pfCode.trim(), pfName.trim(), pfDesc.trim(), Number(pfBudget) || 0);
              if (ok) {
                setPfCode('');
                setPfName('');
                setPfDesc('');
                setShowCreatePf(false);
              }
            }}
            className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden text-xs"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold">Create Portfolio</h3>
              <button type="button" onClick={() => setShowCreatePf(false)} className="p-1 rounded hover:bg-[var(--surface-muted)]"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <input required value={pfCode} onChange={(e) => setPfCode(e.target.value.toUpperCase())} placeholder="PF-AI" className="px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)] font-mono uppercase" />
                <input required value={pfName} onChange={(e) => setPfName(e.target.value)} placeholder="Portfolio Name" className="col-span-2 px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              </div>
              <textarea rows={2} value={pfDesc} onChange={(e) => setPfDesc(e.target.value)} placeholder="Strategic objective / scope" className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              <label className="block">
                <span className="text-[10px] text-[var(--text-muted)]">
                  Budget (INR) {Number(pfBudget) > 0 ? `· ${formatINR(Number(pfBudget))}` : ''}
                </span>
                <input type="number" min={0} placeholder="e.g., 15000000" value={pfBudget} onChange={(e) => setPfBudget(e.target.value)} className="mt-0.5 w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--border)] bg-[var(--surface-muted)]/50">
              <button type="button" onClick={() => setShowCreatePf(false)} className="px-3 py-1.5 rounded border border-[var(--border)]">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-indigo-600 text-white font-medium hover:bg-indigo-700">Create Portfolio</button>
            </div>
          </form>
        </div>
      )}

      {/* Create Project Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4" onClick={() => setShowCreate(false)}>
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="w-full max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold">Create Portfolio Project</h3>
              <button type="button" onClick={() => setShowCreate(false)} className="p-1 rounded hover:bg-[var(--surface-muted)]"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              {createError && (
                <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                  {createError}
                </div>
              )}
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Project Name</label>
                  <input required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g., Enterprise Billing v4" className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Code</label>
                  <input required maxLength={6} value={newCode} onChange={(e) => setNewCode(e.target.value.toUpperCase())} placeholder="BIL" className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-mono uppercase" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Portfolio</label>
                  <select value={newPortfolio} onChange={(e) => setNewPortfolio(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5">
                    {state.portfolios.map((pf) => <option key={pf.id} value={pf.id}>{pf.code} — {pf.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Owner (PM)</label>
                  <select value={newOwner} onChange={(e) => setNewOwner(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5">
                    {visibleUsers.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Priority</label>
                  <select value={newPriority} onChange={(e) => setNewPriority(e.target.value as Priority)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5">
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                    Budget (INR) {Number(newBudget) > 0 ? `· ${formatINR(Number(newBudget))}` : ''}
                  </label>
                  <input type="number" min={0} placeholder="e.g., 5000000" value={newBudget} onChange={(e) => setNewBudget(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5" />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Tags</label>
                  <input value={newTags} onChange={(e) => setNewTags(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Start Date</label>
                  <input type="date" value={newStart} onChange={(e) => setNewStart(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5" />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Target Date</label>
                  <input type="date" value={newTarget} onChange={(e) => setNewTarget(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5" />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--border)] bg-[var(--surface-muted)]/50">
              <button type="button" onClick={() => setShowCreate(false)} className="px-3 py-1.5 text-xs rounded-md border border-[var(--border)]">Cancel</button>
              <button type="submit" className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700">Create Project</button>
            </div>
          </form>
        </div>
      )}
      {/* Accessible Delete Confirmation Dialogs requiring typed code */}
      <ConfirmDialog
        open={Boolean(deleteTargetProject)}
        destructive
        title={`Delete Project ${deleteTargetProject?.code ?? ''}?`}
        description={
          <>
            This permanently deletes <strong>{deleteTargetProject?.name}</strong> and all of its boards, tasks, milestones, and risks.
          </>
        }
        requireText={deleteTargetProject?.code}
        confirmLabel="Delete Project"
        onCancel={() => setDeleteTargetProject(null)}
        onConfirm={() => {
          if (deleteTargetProject) deleteProject(deleteTargetProject.id);
          setDeleteTargetProject(null);
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteTargetPf)}
        destructive
        title={`Delete Portfolio ${deleteTargetPf?.code ?? ''}?`}
        description={
          <>
            This permanently deletes <strong>{deleteTargetPf?.name}</strong> and every project/task inside it.
          </>
        }
        requireText={deleteTargetPf?.code}
        confirmLabel="Delete Portfolio"
        onCancel={() => setDeleteTargetPf(null)}
        onConfirm={() => {
          if (deleteTargetPf) deletePortfolio(deleteTargetPf.id);
          setDeleteTargetPf(null);
        }}
      />
    </div>
  );
}
