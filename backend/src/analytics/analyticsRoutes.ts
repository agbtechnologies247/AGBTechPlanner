import { Router } from 'express';
import { canViewExternalPrivacy } from '../integrations/access.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { evaluatePermission } from '../rbac/policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';
import { consumeAiCredit } from './entitlements.js';
import { buildWeeklyPortfolioReport, computeCapacityForecast, computeFlowMetrics } from './metrics.js';

export const analyticsRouter = Router();

function getScopedData(req: AuthenticatedRequest) {
  const user = req.auth!.user;
  const orgId = user.organizationId;
  const allRoles = memoryStore.getAllRoles();
  const visibleProjects = memoryStore.projects.filter(
    (p) =>
      !p.deletedAt &&
      evaluatePermission({
        userId: user.id,
        isGuest: user.isGuest,
        action: 'project:read',
        targetScope: 'project',
        targetId: p.id,
        scopeChain: { orgId, portfolioId: p.portfolioId, projectId: p.id },
        roleBindings: memoryStore.roleBindings,
        policyOverrides: memoryStore.policyOverrides,
        guestShares: memoryStore.guestShares,
        customRoles: allRoles,
      }).allowed,
  );
  const pIds = new Set(visibleProjects.map((p) => p.id));
  const visibleBoards = memoryStore.boards.filter((b) => b.projectId && pIds.has(b.projectId));
  const visibleTasks = memoryStore.tasks.filter(
    (t) =>
      !t.deletedAt &&
      pIds.has(t.projectId) &&
      canViewExternalPrivacy(user, t) &&
      (!user.isGuest ||
        evaluatePermission({
          userId: user.id,
          isGuest: true,
          action: 'task:read',
          targetScope: 'task',
          targetId: t.id,
          scopeChain: memoryStore.getScopeChainForTask(t.id),
          roleBindings: memoryStore.roleBindings,
          policyOverrides: memoryStore.policyOverrides,
          guestShares: memoryStore.guestShares,
          customRoles: allRoles,
        }).allowed),
  );
  const visibleRisks = memoryStore.risks.filter((r) => !r.deletedAt && pIds.has(r.projectId));
  return { user, orgId, visibleProjects, visibleBoards, visibleTasks, visibleRisks, allRoles };
}

analyticsRouter.get('/flow-metrics', (req: AuthenticatedRequest, res) => {
  const { visibleTasks, visibleBoards } = getScopedData(req);
  res.json(computeFlowMetrics(visibleTasks, visibleBoards));
});

analyticsRouter.get('/weekly-report', (req: AuthenticatedRequest, res) => {
  const { visibleProjects, visibleTasks, visibleRisks, visibleBoards } = getScopedData(req);
  res.json(
    buildWeeklyPortfolioReport({
      projects: visibleProjects,
      tasks: visibleTasks,
      risks: visibleRisks,
      boards: visibleBoards,
    }),
  );
});

analyticsRouter.get('/capacity-forecast', (req: AuthenticatedRequest, res) => {
  const { user, orgId, visibleTasks, visibleBoards, allRoles } = getScopedData(req);
  const canReadRes = evaluatePermission({
    userId: user.id,
    isGuest: user.isGuest,
    action: 'resource:read',
    targetScope: 'org',
    targetId: orgId,
    scopeChain: { orgId },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    customRoles: allRoles,
  });
  if (!canReadRes.allowed) {
    res.status(403).json({ error: 'forbidden', reason: canReadRes.reason, rule: canReadRes.matchedRule });
    return;
  }
  res.json({
    data: computeCapacityForecast({
      tasks: visibleTasks,
      resources: memoryStore.resources,
      boards: visibleBoards,
    }),
  });
});

analyticsRouter.post('/weekly-report/summary', (req: AuthenticatedRequest, res) => {
  const credit = consumeAiCredit(memoryStore.subscription, 1);
  if (!credit.allowed) {
    res.status(429).json({ error: 'ai_credit_limit_reached', message: credit.reason });
    return;
  }
  const { visibleProjects, visibleTasks, visibleRisks, visibleBoards } = getScopedData(req);
  const report = buildWeeklyPortfolioReport({
    projects: visibleProjects,
    tasks: visibleTasks,
    risks: visibleRisks,
    boards: visibleBoards,
  });
  res.json({
    summary: `Portfolio covers ${report.projectCount} active project(s): ${report.atRiskCount} at risk/off-track, ${report.overdueCount} overdue task(s), ${report.criticalRisks.length} critical open risk(s), and ${report.budget.utilizationPct}% budget utilized.`,
    creditsUsed: memoryStore.subscription.aiCreditsUsed,
    creditsRemaining: memoryStore.subscription.aiCreditLimit - memoryStore.subscription.aiCreditsUsed,
    report,
  });
});
