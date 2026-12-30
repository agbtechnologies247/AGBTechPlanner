import { isOverdueInTimeZone } from '../time/dateUtils.js';
import type { Board, Project, ResourceProfile, RiskDecision, Task } from '../types.js';

export interface FlowMetrics {
  avgCycleTimeDays: number;
  throughputLast7Days: number;
  agingWork: Array<{ taskId: string; taskKey: string; title: string; ageDays: number }>;
  burnUp: Array<{ date: string; scope: number; completed: number }>;
}

export function computeFlowMetrics(
  tasks: Task[],
  boards: Board[],
  now: Date = new Date(),
): FlowMetrics {
  const doneColIds = new Set<string>();
  const backlogColIds = new Set<string>();
  for (const b of boards) {
    for (const c of b.columns) {
      if (c.isDoneColumn) doneColIds.add(c.id);
      if (c.key === 'backlog') backlogColIds.add(c.id);
    }
  }

  const activeTasks = tasks.filter((t) => !t.deletedAt);
  const doneTasks = activeTasks.filter((t) => doneColIds.has(t.columnId));

  // Cycle time: createdAt -> reviewedAt/updatedAt in days
  const cycleDays = doneTasks.map((t) => {
    const start = Date.parse(t.createdAt);
    const end = Date.parse(t.reviewedAt ?? t.updatedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
    return (end - start) / 86_400_000;
  });
  const avgCycleTimeDays = cycleDays.length
    ? Number((cycleDays.reduce((a, b) => a + b, 0) / cycleDays.length).toFixed(2))
    : 0;

  const sevenDaysAgoMs = now.getTime() - 7 * 86_400_000;
  const throughputLast7Days = doneTasks.filter((t) => Date.parse(t.reviewedAt ?? t.updatedAt) >= sevenDaysAgoMs).length;

  // Aging work: open tasks not in backlog/done sorted oldest first
  const agingWork = activeTasks
    .filter((t) => !doneColIds.has(t.columnId) && !backlogColIds.has(t.columnId))
    .map((t) => ({
      taskId: t.id,
      taskKey: t.taskKey,
      title: t.title,
      ageDays: Math.max(0, Math.floor((now.getTime() - Date.parse(t.createdAt)) / 86_400_000)),
    }))
    .sort((a, b) => b.ageDays - a.ageDays)
    .slice(0, 20);

  // Simple 7-point daily burn-up snapshot
  const burnUp: FlowMetrics['burnUp'] = [];
  for (let i = 6; i >= 0; i--) {
    const dayEnd = new Date(now.getTime() - i * 86_400_000);
    const dateStr = dayEnd.toISOString().slice(0, 10);
    const cutoff = dayEnd.getTime();
    const scope = activeTasks.filter((t) => Date.parse(t.createdAt) <= cutoff).length;
    const completed = doneTasks.filter((t) => Date.parse(t.reviewedAt ?? t.updatedAt) <= cutoff).length;
    burnUp.push({ date: dateStr, scope, completed });
  }

  return { avgCycleTimeDays, throughputLast7Days, agingWork, burnUp };
}

export function buildWeeklyPortfolioReport(params: {
  projects: Project[];
  tasks: Task[];
  risks: RiskDecision[];
  boards: Board[];
  now?: Date;
}) {
  const now = params.now ?? new Date();
  const doneColIds = new Set<string>();
  params.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => doneColIds.add(c.id)));

  const visibleProjectIds = new Set(params.projects.map((p) => p.id));
  const scopedTasks = params.tasks.filter((t) => !t.deletedAt && visibleProjectIds.has(t.projectId));
  const overdueTasks = scopedTasks.filter((t) => isOverdueInTimeZone(t.dueDate, doneColIds.has(t.columnId), now));
  const criticalRisks = params.risks.filter(
    (r) => !r.deletedAt && visibleProjectIds.has(r.projectId) && r.status !== 'closed' && r.severity === 'critical',
  );
  const totalBudgetInr = params.projects.reduce((sum, p) => sum + p.budgetInr, 0);
  const totalActualInr = params.projects.reduce((sum, p) => sum + p.actualSpendInr, 0);

  return {
    generatedAt: now.toISOString(),
    projectCount: params.projects.length,
    atRiskCount: params.projects.filter((p) => p.status === 'at_risk' || p.status === 'off_track').length,
    overdueCount: overdueTasks.length,
    overdueTasks: overdueTasks.slice(0, 20).map((t) => ({ id: t.id, taskKey: t.taskKey, title: t.title, dueDate: t.dueDate })),
    criticalRisks: criticalRisks.map((r) => ({ id: r.id, projectId: r.projectId, title: r.title, severity: r.severity })),
    budget: {
      totalBudgetInr,
      totalActualInr,
      utilizationPct: totalBudgetInr > 0 ? Math.round((totalActualInr / totalBudgetInr) * 100) : 0,
    },
  };
}

export function computeCapacityForecast(params: {
  tasks: Task[];
  resources: ResourceProfile[];
  boards: Board[];
}) {
  const doneColIds = new Set<string>();
  params.boards.forEach((b) => b.columns.filter((c) => c.isDoneColumn).forEach((c) => doneColIds.add(c.id)));

  const remainingByUser = new Map<string, number>();
  for (const t of params.tasks) {
    if (t.deletedAt || doneColIds.has(t.columnId) || !t.assigneeId) continue;
    const rem = Math.max(0, (t.estimateHours ?? 0) - (t.loggedHours ?? 0));
    remainingByUser.set(t.assigneeId, (remainingByUser.get(t.assigneeId) ?? 0) + rem);
  }

  return params.resources.map((r) => {
    const remainingHours = Number((remainingByUser.get(r.userId) ?? 0).toFixed(1));
    const weeksToClear = r.weeklyCapacityHours > 0 ? Number((remainingHours / r.weeklyCapacityHours).toFixed(2)) : 0;
    return {
      userId: r.userId,
      weeklyCapacityHours: r.weeklyCapacityHours,
      allocatedHours: r.allocatedHours,
      remainingTaskHours: remainingHours,
      projectedWeeks: weeksToClear,
      overallocated: weeksToClear > 4 || r.allocatedHours > r.weeklyCapacityHours,
    };
  });
}
