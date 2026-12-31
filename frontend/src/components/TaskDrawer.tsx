'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Clock,
  Link2,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import { usePlanner } from '@/lib/store';
import type { Priority } from '@/lib/types';

export function TaskDrawer({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  const {
    state,
    visibleTasks,
    visibleUsers,
    can,
    updateTask,
    moveTask,
    deleteTask,
    addTaskDependency,
    removeTaskDependency,
    addTaskAttachment,
    addComment,
    reviewTask,
  } = usePlanner();

  const [newSubtask, setNewSubtask] = useState('');
  const [commentText, setCommentText] = useState('');
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [logDelta, setLogDelta] = useState('1');
  const [reviewNote, setReviewNote] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const titleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const descTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const task = taskId ? state.tasks.find((t) => t.id === taskId) : undefined;

  useEffect(() => {
    if (task) {
      setDraftTitle(task.title);
      setDraftDescription(task.description);
    }
    return () => {
      if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
      if (descTimerRef.current) clearTimeout(descTimerRef.current);
    };
  }, [task?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (task && document.activeElement?.getAttribute('data-field') !== 'title') {
      setDraftTitle(task.title);
    }
  }, [task?.title, task]);

  useEffect(() => {
    if (task && document.activeElement?.getAttribute('data-field') !== 'description') {
      setDraftDescription(task.description);
    }
  }, [task?.description, task]);

  if (!taskId || !task) return null;

  const commitTitle = (value: string) => {
    if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
    titleTimerRef.current = null;
    if (value.trim().length >= 2 && value !== task.title) {
      updateTask(task.id, { title: value });
    }
  };

  const commitDescription = (value: string) => {
    if (descTimerRef.current) clearTimeout(descTimerRef.current);
    descTimerRef.current = null;
    if (value !== task.description) {
      updateTask(task.id, { description: value });
    }
  };

  const project = state.projects.find((p) => p.id === task.projectId);
  const board = state.boards.find((b) => b.id === task.boardId);
  const column = board?.columns.find((c) => c.id === task.columnId);

  const scope = {
    orgId: task.organizationId,
    portfolioId: project?.portfolioId,
    projectId: task.projectId,
    boardId: task.boardId,
    taskId: task.id,
  };

  const canEdit = can('task:edit', scope).allowed;
  const canDelete = can('task:delete', scope).allowed;
  const canComment = can('task:comment', scope).allowed;
  const reviewPerm = can('task:approve_review', scope, {
    resourceAuthorId: task.reporterId,
    resourceAssigneeId: task.assigneeId,
  });

  const doneSubs = task.subtasks.filter((s) => s.isDone).length;
  const effortPct = task.estimateHours > 0 ? Math.min(100, Math.round((task.loggedHours / task.estimateHours) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]" onClick={onClose}>
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl h-full bg-[var(--surface)] border-l border-[var(--border)] shadow-2xl flex flex-col"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-[var(--surface-muted)] border border-[var(--border)]">
              {task.taskKey}
            </span>
            <span className="text-xs text-[var(--text-muted)]">{project?.name}</span>
          </div>
          <div className="flex items-center gap-1">
            {canDelete && (
              <button
                onClick={() => {
                  if (deleteTask(task.id)) onClose();
                }}
                title="Delete Task"
                className="p-1.5 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button onClick={onClose} className="p-1.5 rounded hover:bg-[var(--surface-muted)]">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
          {/* Editable Title */}
          <div>
            <input
              data-field="title"
              disabled={!canEdit}
              value={draftTitle}
              onChange={(e) => {
                const v = e.target.value;
                setDraftTitle(v);
                if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
                titleTimerRef.current = setTimeout(() => commitTitle(v), 400);
              }}
              onBlur={() => commitTitle(draftTitle)}
              className="w-full text-base font-semibold bg-transparent border border-transparent hover:border-[var(--border)] focus:border-indigo-500 rounded px-1.5 py-1 focus:outline-none disabled:opacity-90"
            />
          </div>

          {/* Review Gate Panel (SoD enforced) */}
          {(column?.isReviewGate || task.reviewStatus !== 'none') && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" /> Review Gate ({task.reviewStatus.toUpperCase()})
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">SoD enforced</span>
              </div>
              {reviewPerm.allowed ? (
                <div className="space-y-2">
                  <input
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Optional review note..."
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--border)] bg-[var(--surface)]"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => { reviewTask(task.id, 'approve', reviewNote); setReviewNote(''); }}
                      className="flex-1 py-1.5 rounded bg-emerald-600 text-white font-medium hover:bg-emerald-700 flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve & Move to Done
                    </button>
                    <button
                      onClick={() => { reviewTask(task.id, 'reject', reviewNote); setReviewNote(''); }}
                      className="flex-1 py-1.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-700 flex items-center justify-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90">{reviewPerm.reason}</p>
              )}
            </div>
          )}

          {/* Metadata grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/40 p-3">
            <div>
              <label className="block text-[10px] uppercase text-[var(--text-muted)] mb-1">Status</label>
              <select
                disabled={!canEdit}
                value={task.columnId}
                onChange={(e) => moveTask(task.id, e.target.value)}
                className="w-full px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-xs"
              >
                {board?.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[var(--text-muted)] mb-1">Priority</label>
              <select
                disabled={!canEdit}
                value={task.priority}
                onChange={(e) => updateTask(task.id, { priority: e.target.value as Priority })}
                className="w-full px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-xs"
              >
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[var(--text-muted)] mb-1">Assignee</label>
              <select
                disabled={!canEdit}
                value={task.assigneeId ?? ''}
                onChange={(e) => updateTask(task.id, { assigneeId: e.target.value || null })}
                className="w-full px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-xs"
              >
                <option value="">Unassigned</option>
                {visibleUsers.map((u) => <option key={u.id} value={u.id}>{u.fullName.split(' ')[0]}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-[var(--text-muted)] mb-1">Due Date</label>
              <input
                type="date"
                disabled={!canEdit}
                value={task.dueDate}
                onChange={(e) => updateTask(task.id, { dueDate: e.target.value })}
                className="w-full px-1.5 py-1 rounded border border-[var(--border)] bg-[var(--surface)] text-xs"
              />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[11px] font-semibold mb-1.5">Description</label>
            <textarea
              data-field="description"
              disabled={!canEdit}
              rows={3}
              value={draftDescription}
              onChange={(e) => {
                const v = e.target.value;
                setDraftDescription(v);
                if (descTimerRef.current) clearTimeout(descTimerRef.current);
                descTimerRef.current = setTimeout(() => commitDescription(v), 400);
              }}
              onBlur={() => commitDescription(draftDescription)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          {/* Effort Estimate vs Logged Hours */}
          <div className="rounded-lg border border-[var(--border)] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-indigo-500" /> Effort Tracking
              </span>
              <span className="font-mono text-[11px] tabular-nums">
                {task.loggedHours}h logged / {task.estimateHours}h est ({effortPct}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--surface-muted)] overflow-hidden">
              <div
                className={`h-full rounded-full ${task.loggedHours > task.estimateHours ? 'bg-rose-500' : 'bg-indigo-500'}`}
                style={{ width: `${effortPct}%` }}
              />
            </div>
            {canEdit && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min="0.5"
                  step="0.5"
                  value={logDelta}
                  onChange={(e) => setLogDelta(e.target.value)}
                  className="w-20 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)]"
                />
                <button
                  onClick={() =>
                    updateTask(task.id, {
                      loggedHours: Number((task.loggedHours + (Number(logDelta) || 0)).toFixed(2)),
                    })
                  }
                  className="px-2.5 py-1 rounded bg-indigo-600 text-white text-[11px] font-medium hover:bg-indigo-700"
                >
                  + Log Hours
                </button>
              </div>
            )}
          </div>

          {/* Subtasks / Checklists */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold flex items-center gap-1.5">
                <CheckSquare className="w-3.5 h-3.5 text-indigo-500" /> Subtasks ({doneSubs}/{task.subtasks.length})
              </span>
            </div>
            <div className="space-y-1.5">
              {task.subtasks.map((st) => (
                <div key={st.id} className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] px-2.5 py-1.5">
                  <label className="flex items-center gap-2 cursor-pointer flex-1">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={st.isDone}
                      onChange={() =>
                        updateTask(task.id, {
                          subtasks: task.subtasks.map((s) => (s.id === st.id ? { ...s, isDone: !s.isDone } : s)),
                        })
                      }
                    />
                    <span className={st.isDone ? 'line-through text-[var(--text-muted)]' : ''}>{st.title}</span>
                  </label>
                  {canEdit && (
                    <button
                      onClick={() => updateTask(task.id, { subtasks: task.subtasks.filter((s) => s.id !== st.id) })}
                      className="text-[var(--text-muted)] hover:text-rose-500"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {canEdit && (
              <div className="flex gap-2">
                <input
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && newSubtask.trim()) {
                      e.preventDefault();
                      updateTask(task.id, {
                        subtasks: [...task.subtasks, { id: `st-${Date.now()}`, title: newSubtask.trim(), isDone: false }],
                      });
                      setNewSubtask('');
                    }
                  }}
                  placeholder="Add checklist item..."
                  className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)]"
                />
                <button
                  onClick={() => {
                    if (!newSubtask.trim()) return;
                    updateTask(task.id, {
                      subtasks: [...task.subtasks, { id: `st-${Date.now()}`, title: newSubtask.trim(), isDone: false }],
                    });
                    setNewSubtask('');
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Dependencies */}
          <div className="space-y-2">
            <span className="font-semibold flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-amber-500" /> Dependencies (Blocking / Blocked By)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {task.blockedByIds.map((bid) => {
                const ref = state.tasks.find((t) => t.id === bid);
                return (
                  <span key={bid} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 text-[11px]">
                    Blocked by {ref?.taskKey ?? bid}
                    {canEdit && (
                      <button onClick={() => removeTaskDependency(task.id, bid)}>
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                );
              })}
              {task.blockingIds.map((bid) => {
                const ref = state.tasks.find((t) => t.id === bid);
                return (
                  <span key={bid} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 text-[11px]">
                    Blocks {ref?.taskKey ?? bid}
                    {canEdit && (
                      <button onClick={() => removeTaskDependency(bid, task.id)}>
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                );
              })}
              {task.blockedByIds.length === 0 && task.blockingIds.length === 0 && (
                <span className="text-[11px] text-[var(--text-muted)]">No linked dependencies.</span>
              )}
            </div>
            {canEdit && (
              <select
                defaultValue=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (val && !task.blockedByIds.includes(val)) {
                    addTaskDependency(task.id, val);
                  }
                  e.target.value = '';
                }}
                className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)] text-[11px]"
              >
                <option value="">+ Link &quot;Blocked by&quot; task...</option>
                {visibleTasks.filter((t) => t.id !== task.id).map((t) => (
                  <option key={t.id} value={t.id}>{t.taskKey} — {t.title}</option>
                ))}
              </select>
            )}
          </div>

          {/* Attachments & Links (with ClamAV scan status) */}
          <div className="space-y-2">
            <span className="font-semibold flex items-center gap-1.5">
              <Paperclip className="w-3.5 h-3.5 text-indigo-500" /> Attachments & Links
            </span>
            {task.attachments.map((att) => (
              <div key={att.id} className="flex items-center justify-between rounded border border-[var(--border)] px-2.5 py-1.5">
                <a href={att.url} target="_blank" rel="noreferrer" className="text-indigo-600 dark:text-indigo-400 hover:underline truncate">
                  {att.name}
                </a>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-mono">
                  AV:{att.avScanStatus}
                </span>
              </div>
            ))}
            {canEdit && (
              <div className="flex gap-2">
                <input value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="Label" className="w-1/3 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)]" />
                <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://..." className="flex-1 px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg)]" />
                <button
                  onClick={() => {
                    if (!linkName.trim() || !linkUrl.trim()) return;
                    addTaskAttachment(task.id, linkName.trim(), linkUrl.trim());
                    setLinkName('');
                    setLinkUrl('');
                  }}
                  className="px-2.5 py-1 rounded border border-[var(--border)] hover:bg-[var(--surface-muted)]"
                >
                  Add
                </button>
              </div>
            )}
          </div>

          {/* Comments */}
          <div className="space-y-2">
            <span className="font-semibold flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-indigo-500" /> Comments ({task.comments.length})
            </span>
            <div className="space-y-2">
              {task.comments.map((c) => {
                const author = state.users.find((u) => u.id === c.authorId);
                return (
                  <div
                    key={c.id}
                    className={`rounded-lg border p-2.5 ${
                      c.kind === 'approval'
                        ? 'border-emerald-500/30 bg-emerald-500/5'
                        : c.kind === 'rejection'
                          ? 'border-rose-500/30 bg-rose-500/5'
                          : 'border-[var(--border)] bg-[var(--surface-muted)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span className="font-semibold text-[var(--text)]">{author?.fullName ?? 'Unknown'}</span>
                      <span>{formatDateTime(c.createdAt)}</span>
                    </div>
                    <p className="mt-1 text-xs">{c.body}</p>
                  </div>
                );
              })}
            </div>
            {canComment && (
              <div className="flex gap-2">
                <input
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && commentText.trim()) {
                      addComment(task.id, commentText.trim());
                      setCommentText('');
                    }
                  }}
                  placeholder="Write a comment..."
                  className="flex-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)]"
                />
                <button
                  onClick={() => {
                    if (!commentText.trim()) return;
                    addComment(task.id, commentText.trim());
                    setCommentText('');
                  }}
                  className="px-3 py-1.5 rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Activity Log */}
          <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
            <span className="text-[11px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Activity</span>
            {task.activity.map((a) => {
              const actor = state.users.find((u) => u.id === a.actorId);
              return (
                <div key={a.id} className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    <strong className="text-[var(--text)]">{actor?.fullName.split(' ')[0] ?? 'User'}</strong> · {a.message}
                  </span>
                  <span className="text-[10px]">{formatDateTime(a.createdAt)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}
