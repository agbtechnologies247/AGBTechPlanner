'use client';

import React, { useState } from 'react';
import { Plus, ShieldAlert, FileCheck2, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { usePlanner } from '@/lib/store';
import type { RiskDecision } from '@/lib/types';

export function RisksDecisionsView() {
  const { state, currentUser, visibleProjects, visibleRisks, visibleUsers, can, createRisk, updateRiskStatus, deleteRisk } = usePlanner();
  const [filterType, setFilterType] = useState<'all' | 'risk' | 'decision'>('all');
  const [filterProject, setFilterProject] = useState('all');
  const [showAdd, setShowAdd] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string; type: string } | null>(null);

  const [entryType, setEntryType] = useState<'risk' | 'decision'>('risk');
  const [projectId, setProjectId] = useState(visibleProjects[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<RiskDecision['severity']>('high');
  const [likelihood, setLikelihood] = useState<RiskDecision['likelihood']>('medium');
  const [mitigation, setMitigation] = useState('');
  const [rollsUp, setRollsUp] = useState(true);

  const filtered = visibleRisks.filter((r) => {
    if (filterType !== 'all' && r.entryType !== filterType) return false;
    if (filterProject !== 'all' && r.projectId !== filterProject) return false;
    return true;
  });

  const canCreate = visibleProjects.some((p) =>
    can('risk:manage', { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Risk & Decision Log</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Track project risks and architectural decisions; critical blockers roll up automatically to the Portfolio Overview.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select value={filterType} onChange={(e) => setFilterType(e.target.value as 'all' | 'risk' | 'decision')} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--surface)]">
            <option value="all">Risks & Decisions</option>
            <option value="risk">Risks only</option>
            <option value="decision">Decisions only</option>
          </select>
          <select value={filterProject} onChange={(e) => setFilterProject(e.target.value)} className="px-2 py-1.5 text-xs rounded-md border border-[var(--border)] bg-[var(--surface)]">
            <option value="all">All Visible Projects</option>
            {visibleProjects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
          </select>
          {canCreate && (
            <button onClick={() => setShowAdd(true)} className="px-3 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Log Entry
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)]/70 text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Project</th>
                <th className="py-2.5 px-3">Title & Mitigation</th>
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-3">Owner</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-center">Portfolio Rollup</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filtered.map((r) => {
                const p = state.projects.find((pr) => pr.id === r.projectId);
                const owner = state.users.find((u) => u.id === r.ownerId);
                return (
                  <tr key={r.id} className="hover:bg-[var(--surface-muted)]/40">
                    <td className="py-2.5 px-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium capitalize ${
                        r.entryType === 'risk'
                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          : 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                      }`}>
                        {r.entryType === 'risk' ? <ShieldAlert className="w-3 h-3" /> : <FileCheck2 className="w-3 h-3" />}
                        {r.entryType}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">{p?.code}</td>
                    <td className="py-2.5 px-3 max-w-md">
                      <div className="font-semibold">{r.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{r.mitigation || r.description}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        r.severity === 'critical'
                          ? 'bg-rose-600 text-white'
                          : r.severity === 'high'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : 'bg-slate-500/15 text-[var(--text-muted)]'
                      }`}>
                        {r.severity}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">{owner?.fullName.split(' ')[0] ?? '—'}</td>
                    <td className="py-2.5 px-3">
                      <select
                        value={r.status}
                        onChange={(e) => updateRiskStatus(r.id, e.target.value as RiskDecision['status'])}
                        className="px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--bg)] text-[11px] capitalize"
                      >
                        <option value="open">Open</option>
                        <option value="mitigating">Mitigating</option>
                        <option value="decided">Decided</option>
                        <option value="closed">Closed</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="inline-flex items-center gap-2">
                        {r.rollsUpToPortfolio ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400">
                            Rolled Up
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)] text-[10px]">Local</span>
                        )}
                        {p && can('risk:manage', { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id }).allowed && (
                          <button
                            type="button"
                            aria-label={`Delete ${r.entryType} ${r.title}`}
                            onClick={() => setDeleteTarget({ id: r.id, title: r.title, type: r.entryType })}
                            title="Delete entry"
                            className="p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setShowAdd(false)}>
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim() || !projectId) return;
              const ok = createRisk({
                projectId,
                entryType,
                title: title.trim(),
                description: description.trim(),
                severity,
                likelihood,
                status: entryType === 'decision' ? 'decided' : 'open',
                ownerId: currentUser.id,
                mitigation: mitigation.trim(),
                rollsUpToPortfolio: rollsUp,
              });
              if (ok) {
                setTitle('');
                setDescription('');
                setMitigation('');
                setShowAdd(false);
              }
            }}
            className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <h3 className="text-sm font-semibold">Log Risk or Decision</h3>
              <button type="button" onClick={() => setShowAdd(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <select value={entryType} onChange={(e) => setEntryType(e.target.value as 'risk' | 'decision')} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                  <option value="risk">Risk</option>
                  <option value="decision">Decision</option>
                </select>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                  {visibleProjects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                </select>
              </div>
              <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              <textarea rows={2} value={mitigation} onChange={(e) => setMitigation(e.target.value)} placeholder="Mitigation plan or decision rationale..." className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]" />
              <div className="grid grid-cols-2 gap-3">
                <select value={severity} onChange={(e) => setSeverity(e.target.value as RiskDecision['severity'])} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select value={likelihood} onChange={(e) => setLikelihood(e.target.value as RiskDecision['likelihood'])} className="px-2 py-1.5 rounded border border-[var(--border)] bg-[var(--bg)]">
                  <option value="high">High Likelihood</option>
                  <option value="medium">Medium Likelihood</option>
                  <option value="low">Low Likelihood</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={rollsUp} onChange={(e) => setRollsUp(e.target.checked)} />
                Roll up to Portfolio Overview blocker banner
              </label>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-[var(--border)]">
              <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-1.5 rounded border border-[var(--border)] text-xs">Cancel</button>
              <button type="submit" className="px-3 py-1.5 rounded bg-indigo-600 text-white text-xs font-medium">Save Entry</button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        title={`Delete ${deleteTarget?.type ?? 'entry'}?`}
        description={<>Remove <strong>{deleteTarget?.title}</strong> from the log?</>}
        confirmLabel="Delete"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) deleteRisk(deleteTarget.id);
          setDeleteTarget(null);
        }}
      />
    </div>
  );
}
