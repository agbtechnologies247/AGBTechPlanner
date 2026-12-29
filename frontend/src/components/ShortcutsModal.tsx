'use client';

import React from 'react';
import { X, Keyboard } from 'lucide-react';

const SHORTCUTS = [
  { keys: ['g', 'd'], desc: 'Portfolio Overview Dashboard' },
  { keys: ['g', 'p'], desc: 'Portfolio Kanban (Intake → Delivery)' },
  { keys: ['g', 'b'], desc: 'Project Kanban Board' },
  { keys: ['g', 'c'], desc: 'Cross-Project Kanban View' },
  { keys: ['g', 'm'], desc: 'My Tasks Queue' },
  { keys: ['g', 't'], desc: 'Timeline / Gantt View' },
  { keys: ['g', 'r'], desc: 'Risks & Decisions Log' },
  { keys: ['g', 'a'], desc: 'RBAC, Matrix & Audit Trail' },
  { keys: ['n'], desc: 'Quick-create New Task' },
  { keys: ['/'], desc: 'Focus Global Search' },
  { keys: ['?'], desc: 'Toggle Keyboard Shortcuts' },
  { keys: ['Esc'], desc: 'Close Drawer / Modal' },
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard className="w-4 h-4 text-indigo-500" />
            Keyboard Shortcuts
          </div>
          <button onClick={onClose} className="p-1 rounded hover:bg-[var(--surface-muted)] text-[var(--text-muted)]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="divide-y divide-[var(--border)] max-h-[65vh] overflow-y-auto">
          {SHORTCUTS.map((s) => (
            <div key={s.desc} className="flex items-center justify-between px-4 py-2 text-xs">
              <span className="text-[var(--text)]">{s.desc}</span>
              <div className="flex items-center gap-1">
                {s.keys.map((k) => (
                  <kbd
                    key={k}
                    className="px-1.5 py-0.5 font-mono text-[11px] rounded border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)] shadow-xs"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
