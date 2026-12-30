'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/**
 * Accessible modal confirmation dialog (`role="dialog"`, `aria-modal="true"`).
 * Supports Escape-to-close, focus restoration, and optional typed confirmation text
 * (e.g., requiring the user to type a project or portfolio code before deleting).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  requireText,
  requireTextLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  requireText?: string;
  requireTextLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) {
      setTyped('');
      return;
    }
    const prevFocus = document.activeElement as HTMLElement | null;
    const focusTimer = setTimeout(() => {
      if (requireText && inputRef.current) inputRef.current.focus();
      else confirmBtnRef.current?.focus();
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Tab' && panelRef.current) {
        const focusables = panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, onCancel, requireText]);

  if (!open) return null;

  const canConfirm = !requireText || typed.trim().toUpperCase() === requireText.trim().toUpperCase();

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
      onClick={onCancel}
      role="presentation"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden"
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            {destructive && <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />}
            <h2 id="confirm-dialog-title" className="text-sm font-semibold">
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onCancel}
            className="p-1 rounded hover:bg-[var(--surface-muted)] text-[var(--text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs text-[var(--text)]">
          <div className="leading-relaxed">{description}</div>

          {requireText && (
            <div className="space-y-1.5 pt-1">
              <label htmlFor="confirm-dialog-input" className="block text-[11px] font-medium text-[var(--text-muted)]">
                {requireTextLabel ?? (
                  <>
                    Type <code className="font-mono font-semibold text-[var(--text)]">{requireText}</code> to confirm
                  </>
                )}
              </label>
              <input
                id="confirm-dialog-input"
                ref={inputRef}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={requireText}
                autoComplete="off"
                className="w-full px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg)] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-[var(--border)] bg-[var(--surface-muted)]/50">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--border)] hover:bg-[var(--surface-muted)]"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              if (!canConfirm) return;
              onConfirm();
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md text-white disabled:opacity-45 disabled:cursor-not-allowed ${
              destructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
