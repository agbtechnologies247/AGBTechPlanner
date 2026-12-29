'use client';

import React, { useMemo } from 'react';
import { CheckCircle2, Clock, Inbox, Calendar } from 'lucide-react';
import { formatShortDate, isOverdue } from '@/lib/format';
import { usePlanner } from '@/lib/store';
import type { Task } from '@/lib/types';

export function MyTasksView({ onSelectTask }: { onSelectTask: (taskId: string) => void }) {
  const { state, currentUser, visibleTasks } = usePlanner();

  const doneColIds = useMemo(() => {
    const s = new Set<string>();
    state.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => s.add(c.id)));
    return s;
  }, [state.boards]);

  const myTasks = visibleTasks.filter((t) => t.assigneeId === currentUser.id);
  const buckets = useMemo(() => {
    const overdue: Task[] = [];
    const thisWeek: Task[] = [];
    const upcoming: Task[] = [];
    const done: Task[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    myTasks.forEach((t) => {
      if (doneColIds.has(t.columnId)) {
        done.push(t);
      } else if (isOverdue(t.dueDate, false)) {
        overdue.push(t);
      } else {
        const diff = Math.round((new Date(t.dueDate).getTime() - today.getTime()) / 86_400_000);
        if (diff <= 7) thisWeek.push(t);
        else upcoming.push(t);
      }
    });
    return { overdue, thisWeek, upcoming, done };
  }, [myTasks, doneColIds]);

  const renderGroup = (title: string, items: Task[], icon: React.ReactNode, accent: string) => (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className={`px-4 py-2.5 border-b border-[var(--border)] flex items-center justify-between ${accent}`}>
        <span className="text-xs font-semibold flex items-center gap-1.5">{icon} {title}</span>
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)]">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <div className="px-4 py-5 text-xs text-[var(--text-muted)] text-center">No tasks in this bucket.</div>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {items.map((t) => {
            const p = state.projects.find((pr) => pr.id === t.projectId);
            const b = state.boards.find((br) => br.id === t.boardId);
            const col = b?.columns.find((c) => c.id === t.columnId);
            return (
              <button
                key={t.id}
                onClick={() => onSelectTask(t.id)}
                className="w-full text-left px-4 py-2.5 hover:bg-[var(--surface-muted)]/50 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--surface-muted)] border border-[var(--border)]">{t.taskKey}</span>
                  <span className="font-medium truncate">{t.title}</span>
                  <span className="text-[10px] text-[var(--text-muted)] hidden sm:inline">({p?.code})</span>
                </div>
                <div className="flex items-center gap-3 text-[11px] tabular-nums shrink-0">
                  <span className="px-2 py-0.5 rounded-full bg-[var(--surface-muted)] text-[10px]">{col?.name}</span>
                  <span className="capitalize text-[10px] text-[var(--text-muted)]">{t.priority}</span>
                  <span className="text-[var(--text-muted)]">{formatShortDate(t.dueDate)}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">My Tasks</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Personal execution queue across all visible projects for <span className="font-medium text-[var(--text)]">{currentUser.fullName}</span> ({myTasks.length} assigned).
        </p>
      </div>
      <div className="space-y-3">
        {renderGroup('Overdue', buckets.overdue, <Clock className="w-3.5 h-3.5 text-rose-500" />, 'bg-rose-500/5')}
        {renderGroup('Due This Week', buckets.thisWeek, <Calendar className="w-3.5 h-3.5 text-amber-500" />, 'bg-amber-500/5')}
        {renderGroup('Upcoming', buckets.upcoming, <Inbox className="w-3.5 h-3.5 text-indigo-500" />, 'bg-indigo-500/5')}
        {renderGroup('Completed', buckets.done, <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />, 'bg-emerald-500/5')}
      </div>
    </div>
  );
}
