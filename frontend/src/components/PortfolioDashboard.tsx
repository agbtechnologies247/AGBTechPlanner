'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  FolderKanban,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { formatINR, formatShortDate, isOverdue } from '@/lib/format';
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
  const [pfBudget, setPfBudget] = useState('15000000');

  const [ownerFilter, setOwnerFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');
  const [localSearch, setLocalSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newPortfolio, setNewPortfolio] = useState(state.portfolios[0]?.id ?? 'pf-core');
  const [newOwner, setNewOwner] = useState(currentUser.id);
  const [newPriority, setNewPriority] = useState<Priority>('high');
  const [newBudget, setNewBudget] = useState('5000000');
  const [newStart, setNewStart] = useState('2027-01-01');
  const [newTarget, setNewTarget] = useState('2027-04-30');
  const [newTags, setNewTags] = useState('q1, saas');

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
    if (!newName.trim() || !newCode.trim()) return;
    const ok = createProject({
      portfolioId: newPortfolio,
      code: newCode.trim(),
      name: newName.trim(),
      description: 'New portfolio initiative awaiting discovery.',
      ownerId: newOwner,
      priority: newPriority,
      startDate: newStart,
      targetDate: newTarget,
      budgetInr: Number(newBudget) || 0,
      tags: newTags.split(',').map((t) => t.trim()).filter(Boolean),
    });
    if (ok) {
      setNewName('');
      setNewCode('');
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

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Active Projects</span>
            <Activity className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{activeProjects.length}</span>
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {activeProjects.filter((p) => p.status === 'on_track').length} on track
            </span>
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)] tabular-nums">
            Spend {formatINR(totalActual)} / {formatINR(totalBudget)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Overdue Tasks</span>
            <Clock className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className={`text-2xl font-semibold tabular-nums ${overdueTaskCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
              {overdueTaskCount}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">of {visibleTasks.length} visible</span>
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            {visibleTasks.filter((t) => t.blockedByIds.length > 0).length} tasks with dependencies
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>At-Risk / Off-Track</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className={`text-2xl font-semibold tabular-nums ${atRiskCount > 0 ? 'text-amber-600 dark:text-amber-400' : ''}`}>
              {atRiskCount}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">need attention</span>
          </div>
          <div className="mt-2 text-[11px] text-[var(--text-muted)]">
            {rolledUpRisks.length} critical/high risks rolled up
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Resource Utilization</span>
            <Users className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{avgUtilization}%</span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {state.resources.filter((r) => r.availabilityStatus === 'overallocated').length} overallocated
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
            <div
              className={`h-full rounded-full ${avgUtilization > 95 ? 'bg-rose-500' : avgUtilization > 80 ? 'bg-amber-500' : 'bg-indigo-500'}`}
              style={{ width: `${Math.min(100, avgUtilization)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Rolled-up Critical Blocker Banner */}
      {rolledUpRisks.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
            <span className="font-semibold text-amber-700 dark:text-amber-300">Portfolio Rollup Blockers:</span>
            <span className="text-[var(--text)]">
              {rolledUpRisks.map((r) => r.title).join(' · ')}
            </span>
          </div>
          <span className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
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
      </div>

      {/* High-Density Portfolio Table */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)]/70 text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                <th className="py-2.5 px-3">Project</th>
                <th className="py-2.5 px-3">Owner</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-center">Health</th>
                <th className="py-2.5 px-3">Priority</th>
                <th className="py-2.5 px-3">Dates</th>
                <th className="py-2.5 px-3 text-right">Budget vs Actual (INR)</th>
                <th className="py-2.5 px-3 w-36">% Complete</th>
                <th className="py-2.5 px-3">Tags</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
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
                    <td className="py-2.5 px-3">
                      <button onClick={() => onOpenBoard(p.id)} className="text-left group">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] border border-[var(--border)] text-[var(--text-muted)]">
                            {p.code}
                          </span>
                          <span className="font-medium group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                            {p.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] mt-0.5 capitalize">
                          Stage: {p.portfolioStage.replace('_', ' ')}
                        </div>
                      </button>
                    </td>
                    <td className="py-2.5 px-3">
                      {owner ? (
                        <div className="flex items-center gap-1.5">
                          <span className={`w-5 h-5 rounded-full ${owner.avatarColor} text-white text-[9px] font-semibold flex items-center justify-center shrink-0`}>
                            {owner.initials}
                          </span>
                          <span className="whitespace-nowrap">{owner.fullName.split(' ')[0]}</span>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {canManage ? (
                        <select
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
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <span
                        title={`Health: ${p.health.toUpperCase()}`}
                        className={`inline-block w-2.5 h-2.5 rounded-full ${HEALTH_DOT[p.health]} ring-4 ring-opacity-20 ${p.health === 'green' ? 'ring-emerald-500' : p.health === 'amber' ? 'ring-amber-500' : 'ring-rose-500'}`}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`inline-flex text-[11px] font-medium px-1.5 py-0.5 rounded border capitalize ${PRIORITY_META[p.priority]}`}>
                        {p.priority}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-[11px] text-[var(--text-muted)] tabular-nums">
                      {formatShortDate(p.startDate)} → <span className="text-[var(--text)] font-medium">{formatShortDate(p.targetDate)}</span>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      <div className="font-medium">{formatINR(p.actualSpendInr)}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        of {formatINR(p.budgetInr)} ({burnPct}%)
                      </div>
                    </td>
                    <td className="py-2.5 px-3">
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
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1 max-w-[160px]">
                        {p.tags.map((t) => (
                          <span key={t} className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--surface-muted)] text-[var(--text-muted)]">
                            #{t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => onOpenBoard(p.id)}
                          title="Open Kanban Board"
                          className="p-1.5 rounded hover:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
                        >
                          <FolderKanban className="w-3.5 h-3.5" />
                        </button>
                        {canArchive && (
                          <button
                            onClick={() => toggleArchiveProject(p.id)}
                            title={p.isArchived ? 'Restore Project' : 'Archive Project'}
                            className="p-1.5 rounded hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDeleteProj && (
                          <button
                            onClick={() => {
                              if (window.confirm(`Permanently delete project ${p.code} (${p.name}) and all its boards/tasks?`)) {
                                deleteProject(p.id);
                              }
                            }}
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
                    onClick={() => {
                      if (window.confirm(`Delete portfolio ${pf.code} (${pf.name}) and all child projects/tasks?`)) {
                        deletePortfolio(pf.id);
                      }
                    }}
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
                <span className="text-[10px] text-[var(--text-muted)]">Budget (INR)</span>
                <input type="number" min={0} value={pfBudget} onChange={(e) => setPfBudget(e.target.value)} className="mt-0.5 w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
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
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Budget (INR)</label>
                  <input type="number" value={newBudget} onChange={(e) => setNewBudget(e.target.value)} className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5" />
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
    </div>
  );
}
