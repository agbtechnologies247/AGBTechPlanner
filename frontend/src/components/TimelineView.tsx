'use client';

import React, { useMemo, useState } from 'react';
import { CalendarDays, Diamond } from 'lucide-react';
import { formatShortDate } from '@/lib/format';
import { usePlanner } from '@/lib/store';

export function TimelineView({ onSelectTask }: { onSelectTask: (taskId: string) => void }) {
  const { state, visibleProjects, visibleTasks } = usePlanner();
  const [zoom, setZoom] = useState<'quarter' | 'half'>('quarter');

  const { rangeStart, totalDays, ticks } = useMemo(() => {
    const start = new Date('2026-10-15T00:00:00Z');
    const days = zoom === 'quarter' ? 140 : 220;
    const t: { label: string; leftPct: number }[] = [];
    for (let i = 0; i < days; i += zoom === 'quarter' ? 14 : 30) {
      const d = new Date(start.getTime() + i * 86_400_000);
      t.push({
        label: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
        leftPct: (i / days) * 100,
      });
    }
    return { rangeStart: start, totalDays: days, ticks: t };
  }, [zoom]);

  const toPct = (iso: string) => {
    const d = new Date(iso);
    const diff = (d.getTime() - rangeStart.getTime()) / 86_400_000;
    return Math.max(0, Math.min(100, (diff / totalDays) * 100));
  };

  const todayPct = toPct('2026-12-29');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-indigo-500" /> Timeline / Gantt Roadmap
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Project delivery windows, milestone diamonds, and key task schedules with live today marker.
          </p>
        </div>
        <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
          <button
            onClick={() => setZoom('quarter')}
            className={`px-2.5 py-1 rounded text-[11px] font-medium ${zoom === 'quarter' ? 'bg-indigo-600 text-white' : 'text-[var(--text-muted)]'}`}
          >
            4-Month View
          </button>
          <button
            onClick={() => setZoom('half')}
            className={`px-2.5 py-1 rounded text-[11px] font-medium ${zoom === 'half' ? 'bg-indigo-600 text-white' : 'text-[var(--text-muted)]'}`}
          >
            7-Month View
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-x-auto">
        <div className="min-w-[820px]">
          {/* Header ticks */}
          <div className="grid grid-cols-[240px_1fr] border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[10px] font-mono text-[var(--text-muted)]">
            <div className="px-3 py-2 font-sans font-semibold uppercase tracking-wider">Project / Task</div>
            <div className="relative h-8">
              {ticks.map((t) => (
                <div
                  key={t.label}
                  style={{ left: `${t.leftPct}%` }}
                  className="absolute top-0 bottom-0 border-l border-[var(--border)] pl-1.5 flex items-center whitespace-nowrap"
                >
                  {t.label}
                </div>
              ))}
            </div>
          </div>

          {/* Rows */}
          <div className="divide-y divide-[var(--border)]">
            {visibleProjects.map((project) => {
              const pTasks = visibleTasks.filter((t) => t.projectId === project.id);
              const milestones = state.milestones.filter((m) => m.projectId === project.id);
              const pLeft = toPct(project.startDate);
              const pWidth = Math.max(4, toPct(project.targetDate) - pLeft);
              const barColor =
                project.health === 'green'
                  ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                  : project.health === 'amber'
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-700 dark:text-amber-300'
                    : 'bg-rose-500/20 border-rose-500/50 text-rose-700 dark:text-rose-300';

              return (
                <React.Fragment key={project.id}>
                  {/* Project rollup bar */}
                  <div className="grid grid-cols-[240px_1fr] bg-[var(--surface-muted)]/25">
                    <div className="px-3 py-2.5 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] px-1 rounded bg-[var(--surface-muted)] border border-[var(--border)]">{project.code}</span>
                        <span className="font-semibold truncate">{project.name}</span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                        {formatShortDate(project.startDate)} → {formatShortDate(project.targetDate)}
                      </div>
                    </div>
                    <div className="relative h-12">
                      {/* Today line */}
                      <div style={{ left: `${todayPct}%` }} className="absolute top-0 bottom-0 w-px bg-rose-500/70 z-10" />
                      <div
                        style={{ left: `${pLeft}%`, width: `${pWidth}%` }}
                        className={`absolute top-2.5 h-6 rounded-md border px-2 flex items-center text-[10px] font-semibold truncate ${barColor}`}
                      >
                        {project.code} · {project.status.replace('_', ' ')}
                      </div>
                      {milestones.map((m) => (
                        <div
                          key={m.id}
                          style={{ left: `${toPct(m.dueDate)}%` }}
                          title={`Milestone: ${m.title} (${m.dueDate})`}
                          className="absolute top-1 -translate-x-1/2 z-20"
                        >
                          <Diamond
                            className={`w-3.5 h-3.5 fill-current ${
                              m.status === 'completed'
                                ? 'text-emerald-500'
                                : m.status === 'at_risk'
                                  ? 'text-rose-500'
                                  : 'text-indigo-500'
                            }`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Child task bars */}
                  {pTasks.map((t) => {
                    const tLeft = toPct(t.startDate);
                    const tWidth = Math.max(3, toPct(t.dueDate) - tLeft);
                    return (
                      <div key={t.id} className="grid grid-cols-[240px_1fr] hover:bg-[var(--surface-muted)]/40 transition-colors">
                        <button
                          onClick={() => onSelectTask(t.id)}
                          className="px-3 pl-6 py-1.5 text-left text-[11px] truncate hover:text-indigo-600 dark:hover:text-indigo-400"
                        >
                          <span className="font-mono text-[10px] text-[var(--text-muted)] mr-1.5">{t.taskKey}</span>
                          {t.title}
                        </button>
                        <div className="relative h-8">
                          <div style={{ left: `${todayPct}%` }} className="absolute top-0 bottom-0 w-px bg-rose-500/40" />
                          <button
                            onClick={() => onSelectTask(t.id)}
                            style={{ left: `${tLeft}%`, width: `${tWidth}%` }}
                            title={`${t.taskKey}: ${t.startDate} → ${t.dueDate}`}
                            className="absolute top-1.5 h-5 rounded bg-indigo-500/80 hover:bg-indigo-600 text-white text-[9px] font-mono px-1.5 truncate text-left"
                          >
                            {t.taskKey}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-muted)]">
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 bg-rose-500 inline-block" /> Today (29 Dec)</span>
        <span className="flex items-center gap-1.5"><Diamond className="w-3 h-3 text-emerald-500 fill-current" /> Completed Milestone</span>
        <span className="flex items-center gap-1.5"><Diamond className="w-3 h-3 text-rose-500 fill-current" /> At-Risk Milestone</span>
        <span className="flex items-center gap-1.5"><Diamond className="w-3 h-3 text-indigo-500 fill-current" /> Upcoming Milestone</span>
      </div>
    </div>
  );
}
