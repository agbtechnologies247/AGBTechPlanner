'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { formatINR } from '@/lib/format';
import { usePlanner } from '@/lib/store';
import type { HealthStatus, PortfolioStage } from '@/lib/types';

const STAGES: { key: PortfolioStage; label: string; policy: string; wip: number | null; dot: string }[] = [
  { key: 'intake', label: 'Intake / Funnel', policy: 'Business sponsor & rough INR estimate required.', wip: null, dot: 'bg-slate-400' },
  { key: 'discovery', label: 'Discovery', policy: 'Architecture RFC, risk review & success metric.', wip: 3, dot: 'bg-sky-500' },
  { key: 'commitment_gate', label: 'Commitment Gate', policy: 'Independent Portfolio/Org approval (SoD).', wip: 2, dot: 'bg-amber-500' },
  { key: 'active_delivery', label: 'Active Delivery', policy: 'Funded & staffed on Project Kanban.', wip: 4, dot: 'bg-indigo-500' },
  { key: 'maintenance', label: 'Maintenance / Outcomes', policy: 'GA complete · SLA & adoption tracking.', wip: null, dot: 'bg-emerald-500' },
];

const RAG_RAIL: Record<HealthStatus, string> = {
  green: 'before:bg-emerald-500',
  amber: 'before:bg-amber-500',
  red: 'before:bg-rose-500',
};

export function PortfolioKanban({ onOpenBoard }: { onOpenBoard: (projectId: string) => void }) {
  const { state, visibleProjects, getProjectCompletion, moveProjectStage, approveProjectGate, can } = usePlanner();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [ragFilter, setRagFilter] = useState<'all' | HealthStatus>('all');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Portfolio Kanban (Dual-Tier Upstream Flow)</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Left-edge RAG health rails, bottom INR budget burn spark-bars, collapsible stage rails, and SoD commitment gates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* RAG Filter Pills */}
          <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-[11px]">
            {(
              [
                ['all', 'All'],
                ['red', 'Off Track'],
                ['amber', 'At Risk'],
                ['green', 'On Track'],
              ] as ['all' | HealthStatus, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setRagFilter(k)}
                className={`px-2 py-1 rounded font-medium flex items-center gap-1 transition-colors ${
                  ragFilter === k ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {k !== 'all' && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      k === 'green' ? 'bg-emerald-500' : k === 'amber' ? 'bg-amber-500' : 'bg-rose-500'
                    }`}
                  />
                )}
                {label}
              </button>
            ))}
          </div>

          <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            <ShieldCheck className="w-3.5 h-3.5" /> SoD Active
          </span>
        </div>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-4 items-start">
        {STAGES.map((stage) => {
          const cards = visibleProjects.filter(
            (p) => !p.isArchived && p.portfolioStage === stage.key && (ragFilter === 'all' || p.health === ragFilter),
          );
          const stageBudget = cards.reduce((a, p) => a + p.budgetInr, 0);
          const wipRatio = stage.wip ? cards.length / stage.wip : 0;
          const wipExceeded = stage.wip !== null && cards.length > stage.wip;
          const wipWarn = stage.wip !== null && !wipExceeded && wipRatio >= 0.8;
          const isCollapsed = Boolean(collapsed[stage.key]);

          const handleDrop = () => {
            if (draggingId) {
              moveProjectStage(draggingId, stage.key);
              setDraggingId(null);
            }
          };

          if (isCollapsed) {
            return (
              <div
                key={stage.key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => setCollapsed((p) => ({ ...p, [stage.key]: false }))}
                className="w-9 shrink-0 min-h-[420px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:border-indigo-400/50 flex flex-col items-center py-3 gap-3 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <span className="font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-full bg-[var(--surface)] border border-[var(--border)]">
                  {cards.length}
                </span>
                <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-semibold tracking-wide text-slate-500">
                  {stage.label}
                </span>
              </div>
            );
          }

          return (
            <div
              key={stage.key}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className={`w-[280px] shrink-0 rounded-xl border flex flex-col min-h-[460px] transition-colors ${
                wipExceeded
                  ? 'border-rose-500/40 bg-rose-500/[0.03]'
                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-100/60 dark:bg-[#0e131d]'
              }`}
            >
              {/* Stage Header with WIP Gauge + Budget Rollup */}
              <div className={`p-2.5 pb-2 rounded-t-xl border-b border-slate-200/60 dark:border-slate-800/80 ${wipExceeded ? 'bg-rose-500/[0.06]' : ''}`}>
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${stage.dot}`} />
                    <span className="text-xs font-semibold truncate">{stage.label}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full flex items-center gap-1 ${
                        wipExceeded
                          ? 'bg-rose-500 text-white font-semibold'
                          : wipWarn
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-muted)]'
                      }`}
                    >
                      {wipExceeded && <AlertTriangle className="w-2.5 h-2.5" />}
                      {cards.length}
                      {stage.wip ? `/${stage.wip}` : ''}
                    </span>
                    <button
                      onClick={() => setCollapsed((p) => ({ ...p, [stage.key]: true }))}
                      className="p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text)]"
                      title="Collapse stage"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {stage.wip !== null && (
                  <div className="mt-2 h-[3px] w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${wipExceeded ? 'bg-rose-500' : wipWarn ? 'bg-amber-500' : 'bg-slate-400 dark:bg-slate-600'}`}
                      style={{ width: `${Math.min(100, wipRatio * 100)}%` }}
                    />
                  </div>
                )}

                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                  <span className="truncate max-w-[175px]" title={stage.policy}>{stage.policy}</span>
                  {stageBudget > 0 && (
                    <span className="font-mono tabular-nums font-semibold text-[var(--text)] shrink-0">
                      {formatINR(stageBudget)}
                    </span>
                  )}
                </div>
              </div>

              {/* Project Cards */}
              <div className="p-2 flex flex-col gap-2 flex-1">
                {cards.map((p) => {
                  const owner = state.users.find((u) => u.id === p.ownerId);
                  const comp = getProjectCompletion(p.id);
                  const burnPct = p.budgetInr > 0 ? Math.min(100, Math.round((p.actualSpendInr / p.budgetInr) * 100)) : 0;
                  const gatePerm = can(
                    'portfolio:approve_gate',
                    { orgId: p.organizationId, portfolioId: p.portfolioId, projectId: p.id },
                    { resourceAuthorId: p.createdBy, resourceAssigneeId: p.ownerId },
                  );

                  return (
                    <div
                      key={p.id}
                      draggable
                      onDragStart={() => setDraggingId(p.id)}
                      onDragEnd={() => setDraggingId(null)}
                      className={`relative overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-[var(--surface)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] cursor-grab active:cursor-grabbing hover:border-indigo-400/60 transition-colors before:absolute before:inset-y-0 before:left-0 before:w-[3px] ${RAG_RAIL[p.health]}`}
                    >
                      <div className="p-3 pl-3.5 pb-2.5 flex flex-col gap-2">
                        {/* Band 1 */}
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[10px] text-[var(--text-muted)]">{p.code}</span>
                          <span className="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">{comp}% done</span>
                        </div>

                        {/* Band 2 */}
                        <h3 className="text-[13px] font-medium leading-[1.35] line-clamp-2">{p.name}</h3>

                        {/* Capped Tags */}
                        <div className="flex flex-wrap gap-1">
                          {p.tags.slice(0, 2).map((t) => (
                            <span key={t} className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                              #{t}
                            </span>
                          ))}
                          {p.tags.length > 2 && (
                            <span className="text-[10px] font-mono text-[var(--text-muted)]">+{p.tags.length - 2}</span>
                          )}
                        </div>

                        {/* Commitment Gate SoD Panel */}
                        {stage.key === 'commitment_gate' && (
                          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
                            {gatePerm.allowed ? (
                              <button
                                onClick={() => approveProjectGate(p.id)}
                                className="w-full py-1 px-2 rounded-md text-[11px] font-medium bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center gap-1"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Approve Gate
                              </button>
                            ) : (
                              <div className="text-[10px] text-amber-600 dark:text-amber-400 flex items-start gap-1">
                                {gatePerm.matchedRule === 'separation_of_duties' ? (
                                  <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" />
                                ) : (
                                  <Lock className="w-3 h-3 mt-0.5 shrink-0" />
                                )}
                                <span>{gatePerm.reason}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Band 3: Footer */}
                        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[10px]">
                          <div className="flex items-center gap-1.5">
                            {owner && (
                              <span
                                title={owner.fullName}
                                className={`w-5 h-5 rounded-full ${owner.avatarColor} text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-white dark:ring-[#121722]`}
                              >
                                {owner.initials}
                              </span>
                            )}
                            <span className="font-mono tabular-nums text-[var(--text-muted)]">
                              {formatINR(p.actualSpendInr)} / {formatINR(p.budgetInr)}
                            </span>
                          </div>
                          <button
                            onClick={() => onOpenBoard(p.id)}
                            className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
                          >
                            Board <ArrowRight className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>

                      {/* 2px Budget Burn Spark-Bar */}
                      <div
                        title={`Budget burn: ${formatINR(p.actualSpendInr)} / ${formatINR(p.budgetInr)} (${burnPct}%)`}
                        className="h-[2px] w-full bg-slate-100 dark:bg-slate-800"
                      >
                        <div
                          className={`h-full ${burnPct >= 95 ? 'bg-rose-500' : burnPct >= 75 ? 'bg-amber-500' : 'bg-indigo-500'}`}
                          style={{ width: `${burnPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
                {cards.length === 0 && (
                  <div className="rounded-lg border border-dashed border-slate-300/70 dark:border-slate-700 py-8 text-center text-[11px] text-[var(--text-muted)]">
                    Drop project here
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
