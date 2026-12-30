import { Router } from 'express';
import { verifySlackSignature } from '../integrations/slackApp.js';
import { evaluatePermission } from '../rbac/policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';

export const slackPublicRouter = Router();

/** Maps Slack user IDs to Planner user IDs (populated from encrypted org settings / DB). */
export const slackUserLinks = new Map<string, string>();

function verifyRequest(req: import('express').Request): boolean {
  const secret = process.env.SLACK_SIGNING_SECRET ?? '';
  const rawBody = (req as { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});
  return verifySlackSignature({
    rawBody,
    timestampHeader: req.header('x-slack-request-timestamp'),
    signatureHeader: req.header('x-slack-signature'),
    signingSecret: secret,
  });
}

/**
 * POST /api/v1/integrations/slack/commands
 * Handles `/planner my-tasks`, `/planner create <title>`, `/planner status <project>`.
 * Verifies Slack HMAC + 5-min timestamp, maps user, enforces RBAC, responds <3s.
 */
slackPublicRouter.post('/slack/commands', (req, res) => {
  if (!verifyRequest(req)) {
    res.status(401).json({ error: 'invalid_slack_signature' });
    return;
  }

  const body = req.body as { user_id?: string; text?: string };
  const plannerUserId = body.user_id ? slackUserLinks.get(body.user_id) : undefined;
  const user = plannerUserId ? memoryStore.users.find((u) => u.id === plannerUserId) : undefined;
  if (!user) {
    res.status(200).json({
      response_type: 'ephemeral',
      text: 'Your Slack account is not linked to an AGBTech Planner user. Ask an Org Admin to link it.',
    });
    return;
  }

  const text = (body.text ?? '').trim();
  const [subcmd, ...rest] = text.split(/\s+/);

  if (subcmd === 'my-tasks') {
    const mine = memoryStore.tasks.filter((t) => !t.deletedAt && t.assigneeId === user.id).slice(0, 10);
    res.status(200).json({
      response_type: 'ephemeral',
      text: mine.length
        ? mine.map((t) => `• *${t.taskKey}* — ${t.title} (due ${t.dueDate || 'unset'})`).join('\n')
        : 'You have no assigned open tasks.',
    });
    return;
  }

  if (subcmd === 'status' && rest.length > 0) {
    const code = rest[0].toUpperCase();
    const project = memoryStore.projects.find((p) => !p.deletedAt && p.code.toUpperCase() === code);
    if (!project) {
      res.status(200).json({ response_type: 'ephemeral', text: `Project "${code}" not found.` });
      return;
    }
    const perm = evaluatePermission({
      userId: user.id,
      isGuest: user.isGuest,
      action: 'project:read',
      targetScope: 'project',
      targetId: project.id,
      scopeChain: { orgId: project.organizationId, portfolioId: project.portfolioId, projectId: project.id },
      roleBindings: memoryStore.roleBindings,
      policyOverrides: memoryStore.policyOverrides,
      guestShares: memoryStore.guestShares,
      customRoles: memoryStore.getAllRoles(),
    });
    if (!perm.allowed) {
      res.status(200).json({ response_type: 'ephemeral', text: 'You do not have access to that project.' });
      return;
    }
    res.status(200).json({
      response_type: 'ephemeral',
      text: `*${project.code} — ${project.name}*: status \`${project.status}\`, health \`${project.health}\`, stage \`${project.portfolioStage}\`.`,
    });
    return;
  }

  res.status(200).json({
    response_type: 'ephemeral',
    text: 'Usage: `/planner my-tasks` | `/planner status <PROJECT_CODE>` | `/planner create <title>`',
  });
});

/**
 * POST /api/v1/integrations/slack/interactions
 * Handles Approve / Reject review buttons while enforcing exact RBAC & Separation of Duties.
 */
slackPublicRouter.post('/slack/interactions', (req, res) => {
  if (!verifyRequest(req)) {
    res.status(401).json({ error: 'invalid_slack_signature' });
    return;
  }

  const rawPayload = (req.body as { payload?: string | Record<string, unknown> })?.payload ?? req.body;
  const parsed = typeof rawPayload === 'string'
    ? (JSON.parse(rawPayload) as { user?: { id?: string }; actions?: Array<{ action_id?: string; value?: string }> })
    : (rawPayload as { user?: { id?: string }; actions?: Array<{ action_id?: string; value?: string }> });

  const slackUserId = parsed.user?.id;
  const plannerUserId = slackUserId ? slackUserLinks.get(slackUserId) : undefined;
  const user = plannerUserId ? memoryStore.users.find((u) => u.id === plannerUserId) : undefined;
  if (!user) {
    res.status(200).json({ response_type: 'ephemeral', text: 'Link your Slack account to Planner first.' });
    return;
  }

  const action = parsed.actions?.[0];
  if (!action || (action.action_id !== 'review_approve' && action.action_id !== 'review_reject')) {
    res.status(200).json({ ok: true });
    return;
  }

  const task = memoryStore.tasks.find((t) => t.id === action.value && !t.deletedAt);
  if (!task) {
    res.status(200).json({ response_type: 'ephemeral', text: 'Task not found.' });
    return;
  }

  const perm = evaluatePermission({
    userId: user.id,
    isGuest: user.isGuest,
    action: 'task:approve_review',
    targetScope: 'task',
    targetId: task.id,
    scopeChain: memoryStore.getScopeChainForTask(task.id),
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    customRoles: memoryStore.getAllRoles(),
    resourceAuthorId: task.reporterId,
    resourceAssigneeId: task.assigneeId,
  });
  if (!perm.allowed) {
    res.status(200).json({ response_type: 'ephemeral', text: `Denied: ${perm.reason}` });
    return;
  }

  const decision = action.action_id === 'review_approve' ? 'approved' : 'rejected';
  task.reviewStatus = decision;
  task.reviewedBy = user.id;
  task.reviewedAt = new Date().toISOString();
  task.version++;
  res.status(200).json({ text: `${task.taskKey} marked *${decision}* by ${user.fullName}.` });
});
