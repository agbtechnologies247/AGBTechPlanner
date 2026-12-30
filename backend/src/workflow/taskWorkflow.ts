import { z } from 'zod';
import type { Board, BoardColumn, Task } from '../types.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates strict YYYY-MM-DD calendar date (rejects 'not-a-date', '2026-02-30', etc.).
 */
export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const isoDateSchema = z
  .string()
  .refine(isValidIsoDate, { message: 'Date must be a valid YYYY-MM-DD calendar date.' });

export const optionalIsoDateSchema = z
  .string()
  .refine((v) => v === '' || isValidIsoDate(v), {
    message: 'Date must be empty or a valid YYYY-MM-DD calendar date.',
  });

export type WorkflowTransitionCheck =
  | { ok: true; targetColumn: BoardColumn; nextReviewStatus: Task['reviewStatus'] }
  | { ok: false; status: number; error: string; message: string };

/**
 * Single source of truth for task column transition rules:
 *  - Target column must belong to the task's board.
 *  - If the board has a review-gate column, moving/creating into a Done column
 *    requires `reviewStatus === 'approved'`.
 *  - Entering a review-gate column sets `reviewStatus` to `'pending'`.
 */
export function validateTaskTransition(params: {
  board: Board | undefined;
  targetColumnId: string;
  currentReviewStatus: Task['reviewStatus'];
}): WorkflowTransitionCheck {
  const { board, targetColumnId, currentReviewStatus } = params;
  if (!board) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_column',
      message: 'Board not found for task.',
    };
  }

  const targetColumn = board.columns.find((c) => c.id === targetColumnId);
  if (!targetColumn) {
    return {
      ok: false,
      status: 400,
      error: 'invalid_column',
      message: 'Target column does not exist on this board.',
    };
  }

  const boardHasReviewGate = board.columns.some((c) => c.isReviewGate);
  if (targetColumn.isDoneColumn && boardHasReviewGate && currentReviewStatus !== 'approved') {
    return {
      ok: false,
      status: 409,
      error: 'review_required',
      message: 'This board requires independent review approval before a task can enter Done.',
    };
  }

  const nextReviewStatus: Task['reviewStatus'] = targetColumn.isReviewGate
    ? 'pending'
    : currentReviewStatus;

  return { ok: true, targetColumn, nextReviewStatus };
}
