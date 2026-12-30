import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { decryptToken, encryptToken, verifyGithubWebhookSignature } from '../integrations/crypto.js';
import {
  applyGithubItemsIdempotently,
  fetchAllGithubProjectItems,
  fetchGithubProjectItemByNodeId,
  fetchGithubProjects,
} from '../integrations/githubProjects.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { evaluatePermission } from '../rbac/policyEngine.js';
import { memoryStore } from '../store/memoryStore.js';
import type { IntegrationConfig } from '../types.js';

export const githubPublicWebhookRouter = Router();
export const githubRouter = Router();

function canManageIntegrations(req: AuthenticatedRequest) {
  const user = req.auth!.user;
  return evaluatePermission({
    userId: user.id,
    isGuest: user.isGuest,
    action: 'org:manage_settings',
    targetScope: 'org',
    targetId: user.organizationId,
    scopeChain: { orgId: user.organizationId },
    roleBindings: memoryStore.roleBindings,
    policyOverrides: memoryStore.policyOverrides,
    guestShares: memoryStore.guestShares,
    customRoles: memoryStore.getAllRoles(),
  });
}

function sanitizeIntegration(i: IntegrationConfig) {
  // Never expose tokenCiphertext or webhookSecretHash to clients!
  const { tokenCiphertext: _ct, webhookSecretHash: _wh, ...safe } = i;
  return safe;
}

function deny(res: Response, decision: { reason: string; matchedRule: string }) {
  res.status(403).json({ error: 'forbidden', reason: decision.reason, rule: decision.matchedRule });
}

/**
 * POST /api/v1/integrations/github/webhook
 * Public endpoint for GitHub App organization webhooks (`projects_v2_item`, `issues`).
 * Verifies HMAC-SHA256 signature and ignores duplicate `X-GitHub-Delivery` IDs.
 */
githubPublicWebhookRouter.post('/github/webhook', async (req, res) => {
  const signature = req.header('x-hub-signature-256');
  const deliveryId = req.header('x-github-delivery') ?? '';
  const eventName = req.header('x-github-event') ?? '';
  const rawBody = (req as { rawBody?: Buffer }).rawBody ?? JSON.stringify(req.body ?? {});

  const secret = process.env.GITHUB_WEBHOOK_SECRET || config.webhookSecret;
  if (!verifyGithubWebhookSignature(rawBody, signature, secret)) {
    res.status(401).json({ error: 'invalid_signature', message: 'Webhook signature verification failed.' });
    return;
  }

  if (deliveryId && memoryStore.webhookDeliveries.has(`github:${deliveryId}`)) {
    res.status(200).json({ status: 'duplicate_ignored', deliveryId });
    return;
  }

  const payload = req.body as {
    action?: string;
    projects_v2_item?: { node_id?: string; project_node_id?: string; is_archived?: boolean };
  };

  // Match active integration for the project_node_id (if present)
  const integration = payload.projects_v2_item?.project_node_id
    ? memoryStore.integrations.find(
        (i) => i.provider === 'github' && i.status === 'active' && i.projectNodeId === payload.projects_v2_item?.project_node_id,
      )
    : undefined;

  if (integration && integration.targetProjectId && integration.targetBoardId && eventName === 'projects_v2_item' && payload.projects_v2_item?.node_id) {
    const itemNodeId = payload.projects_v2_item.node_id;
    const isDeleted = payload.action === 'deleted';
    const isArchivedAction = payload.action === 'archived';

    if (isDeleted) {
      applyGithubItemsIdempotently({
        integration,
        targetProjectId: integration.targetProjectId,
        targetBoardId: integration.targetBoardId,
        actorUserId: integration.createdBy,
        items: [{ nodeId: itemNodeId, isDeleted: true }],
      });
    } else if (isArchivedAction) {
      applyGithubItemsIdempotently({
        integration,
        targetProjectId: integration.targetProjectId,
        targetBoardId: integration.targetBoardId,
        actorUserId: integration.createdBy,
        items: [{ nodeId: itemNodeId, isArchived: true }],
      });
    } else {
      try {
        const token = decryptToken(integration.tokenCiphertext);
        const fetchedItem = await fetchGithubProjectItemByNodeId({ token, itemNodeId });
        if (fetchedItem) {
          if (payload.projects_v2_item.is_archived === true) {
            fetchedItem.isArchived = true;
          }
          applyGithubItemsIdempotently({
            integration,
            targetProjectId: integration.targetProjectId,
            targetBoardId: integration.targetBoardId,
            actorUserId: integration.createdBy,
            items: [fetchedItem],
          });
        }
      } catch (err) {
        integration.lastError = err instanceof Error ? err.message : 'Webhook item fetch failed';
        res.status(502).json({ error: 'github_fetch_failed', message: 'Failed to fetch updated item from GitHub.' });
        return;
      }
    }
  }

  if (deliveryId) {
    memoryStore.webhookDeliveries.add(`github:${deliveryId}`);
  }

  res.status(200).json({ ok: true, event: eventName, deliveryId, action: payload.action ?? null });
});

/**
 * GET /api/v1/integrations
 * Lists tenant integrations (tokens stripped).
 */
githubRouter.get('/', (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);
  const list = memoryStore.integrations
    .filter((i) => i.organizationId === req.auth!.organizationId)
    .map(sanitizeIntegration);
  res.json({ data: list });
});

/**
 * GET /api/v1/integrations/github/projects?accountType=organization|personal&accountLogin=...
 * Discovers accessible GitHub Projects v2 for mapping & preview.
 * Requires token via `x-github-token` header OR an existing saved `integrationId`.
 */
githubRouter.get('/github/projects', async (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);

  const accountType = req.query.accountType === 'personal' ? 'personal' : 'organization';
  const accountLogin = typeof req.query.accountLogin === 'string' ? req.query.accountLogin.trim() : '';
  const integrationId = typeof req.query.integrationId === 'string' ? req.query.integrationId : '';
  let token = req.header('x-github-token') || '';

  if (!token && integrationId) {
    const existing = memoryStore.integrations.find((i) => i.id === integrationId && i.organizationId === req.auth!.organizationId);
    if (existing) token = decryptToken(existing.tokenCiphertext);
  }
  if (!accountLogin || !token) {
    res.status(400).json({ error: 'missing_params', message: 'accountLogin and GitHub token (or saved integrationId) are required.' });
    return;
  }

  try {
    const data = await fetchGithubProjects({ token, accountType, accountLogin });
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'github_api_error', message: err instanceof Error ? err.message : 'GitHub request failed' });
  }
});

/**
 * POST /api/v1/integrations/github/import
 * Creates (or reuses) a one-way read-only GitHub Projects v2 integration,
 * encrypts the token with AES-256-GCM, and imports items idempotently.
 */
githubRouter.post('/github/import', async (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);

  const parsed = z
    .object({
      accountType: z.enum(['organization', 'personal']),
      accountLogin: z.string().min(1),
      projectNodeId: z.string().min(1),
      projectNumber: z.number().int().optional(),
      projectTitle: z.string().min(1),
      targetProjectId: z.string().min(1),
      token: z.string().min(10),
      statusColumnMap: z.record(z.string()).default({}),
      loginUserMap: z.record(z.string()).default({}),
      previewOnly: z.boolean().default(false),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }

  const targetBoard = memoryStore.boards.find((b) => b.projectId === parsed.data.targetProjectId);
  if (!targetBoard) {
    res.status(404).json({ error: 'target_board_not_found' });
    return;
  }

  try {
    const fetched = await fetchAllGithubProjectItems({
      token: parsed.data.token,
      projectNodeId: parsed.data.projectNodeId,
    });

    if (parsed.data.previewOnly) {
      res.json({
        preview: true,
        count: fetched.items.length,
        items: fetched.items.slice(0, 25),
        rateRemaining: fetched.rateRemaining,
      });
      return;
    }

    const now = new Date().toISOString();
    const user = req.auth!.user;
    let integration = memoryStore.integrations.find(
      (i) =>
        i.organizationId === user.organizationId &&
        i.provider === 'github' &&
        i.projectNodeId === parsed.data.projectNodeId &&
        i.targetProjectId === parsed.data.targetProjectId,
    );
    if (integration) {
      integration.accountType = parsed.data.accountType;
      integration.accountLogin = parsed.data.accountLogin;
      integration.projectNumber = parsed.data.projectNumber ?? integration.projectNumber;
      integration.projectTitle = parsed.data.projectTitle;
      integration.targetBoardId = targetBoard.id;
      integration.tokenCiphertext = encryptToken(parsed.data.token);
      integration.statusColumnMap = parsed.data.statusColumnMap;
      integration.loginUserMap = parsed.data.loginUserMap;
      integration.status = 'active';
      integration.lastError = null;
      integration.updatedAt = now;
    } else {
      integration = {
        id: `int-gh-${crypto.randomUUID().slice(0, 8)}`,
        organizationId: user.organizationId,
        provider: 'github',
        accountType: parsed.data.accountType,
        accountLogin: parsed.data.accountLogin,
        projectNodeId: parsed.data.projectNodeId,
        projectNumber: parsed.data.projectNumber ?? null,
        projectTitle: parsed.data.projectTitle,
        targetProjectId: parsed.data.targetProjectId,
        targetBoardId: targetBoard.id,
        syncMode: 'one_way_readonly', // Ship read-only one-way sync first
        tokenCiphertext: encryptToken(parsed.data.token),
        statusColumnMap: parsed.data.statusColumnMap,
        loginUserMap: parsed.data.loginUserMap,
        status: 'active',
        lastSyncedAt: null,
        createdBy: user.id,
        createdAt: now,
        updatedAt: now,
      };
      memoryStore.integrations.push(integration);
    }

    const stats = applyGithubItemsIdempotently({
      integration,
      targetProjectId: parsed.data.targetProjectId,
      targetBoardId: targetBoard.id,
      actorUserId: user.id,
      items: fetched.items,
    });

    memoryStore.syncCursors.push({
      id: `cur-${crypto.randomUUID().slice(0, 8)}`,
      organizationId: user.organizationId,
      integrationId: integration.id,
      streamKey: 'projects_v2_items',
      cursorValue: fetched.endCursor,
      lastPolledAt: now,
      rateRemaining: fetched.rateRemaining,
      rateResetAt: fetched.rateResetAt,
    });

    memoryStore.appendAudit(
      user.id,
      user.defaultRole,
      'integration.github.imported',
      'org',
      user.organizationId,
      `Connected GitHub ${parsed.data.accountType} project "${parsed.data.projectTitle}" (${stats.created} created, ${stats.updated} updated).`,
    );

    res.status(201).json({ integration: sanitizeIntegration(integration), stats });
  } catch (err) {
    res.status(502).json({ error: 'github_sync_failed', message: err instanceof Error ? err.message : 'Import failed' });
  }
});

/**
 * POST /api/v1/integrations/github/sync
 * Manual / scheduled incremental poll sync (essential for personal accounts without webhooks).
 */
githubRouter.post('/github/sync', async (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);

  const parsed = z.object({ integrationId: z.string() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error' });
    return;
  }

  const integration = memoryStore.integrations.find(
    (i) => i.id === parsed.data.integrationId && i.organizationId === req.auth!.organizationId,
  );
  if (!integration || !integration.projectNodeId || !integration.targetProjectId || !integration.targetBoardId) {
    res.status(404).json({ error: 'integration_not_found' });
    return;
  }

  try {
    const token = decryptToken(integration.tokenCiphertext);
    const fetched = await fetchAllGithubProjectItems({
      token,
      projectNodeId: integration.projectNodeId,
    });
    const stats = applyGithubItemsIdempotently({
      integration,
      targetProjectId: integration.targetProjectId,
      targetBoardId: integration.targetBoardId,
      actorUserId: req.auth!.user.id,
      items: fetched.items,
      markMissingAsDeleted: true,
    });
    integration.status = 'active';
    integration.lastError = null;
    res.json({ integration: sanitizeIntegration(integration), stats, rateRemaining: fetched.rateRemaining });
  } catch (err) {
    integration.status = 'error';
    integration.lastError = err instanceof Error ? err.message : 'Sync failed';
    res.status(502).json({ error: 'github_sync_failed', message: integration.lastError });
  }
});

/**
 * PATCH /api/v1/integrations/:id/mapping
 * Updates status->column and GitHub login->user mappings (with optional preview count)
 * without requiring the admin to re-paste the token.
 */
githubRouter.patch('/:id/mapping', (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);

  const integration = memoryStore.integrations.find(
    (i) => i.id === req.params.id && i.organizationId === req.auth!.organizationId,
  );
  if (!integration) {
    res.status(404).json({ error: 'integration_not_found' });
    return;
  }

  const parsed = z
    .object({
      statusColumnMap: z.record(z.string()).optional(),
      loginUserMap: z.record(z.string()).optional(),
    })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'validation_error', details: parsed.error.flatten() });
    return;
  }

  // Validate mapped columns belong to target board and mapped users belong to org
  if (parsed.data.statusColumnMap && integration.targetBoardId) {
    const board = memoryStore.boards.find((b) => b.id === integration.targetBoardId);
    const validCols = new Set(board?.columns.map((c) => c.id) ?? []);
    for (const colId of Object.values(parsed.data.statusColumnMap)) {
      if (!validCols.has(colId)) {
        res.status(400).json({ error: 'invalid_column', message: `Mapped column "${colId}" does not belong to target board.` });
        return;
      }
    }
    integration.statusColumnMap = parsed.data.statusColumnMap;
  }
  if (parsed.data.loginUserMap) {
    const validUsers = new Set(
      memoryStore.users.filter((u) => u.organizationId === req.auth!.organizationId).map((u) => u.id),
    );
    for (const uid of Object.values(parsed.data.loginUserMap)) {
      if (!validUsers.has(uid)) {
        res.status(400).json({ error: 'invalid_user', message: `Mapped user "${uid}" does not exist in this organization.` });
        return;
      }
    }
    integration.loginUserMap = parsed.data.loginUserMap;
  }

  integration.updatedAt = new Date().toISOString();
  const cursor = memoryStore.syncCursors.find(
    (c) => c.integrationId === integration.id && c.streamKey === 'projects_v2_items',
  );
  res.json({ integration: sanitizeIntegration(integration), cursor: cursor ?? null });
});

/**
 * DELETE /api/v1/integrations/:id
 * Disconnects an integration and purges its encrypted token.
 */
githubRouter.delete('/:id', (req: AuthenticatedRequest, res) => {
  const perm = canManageIntegrations(req);
  if (!perm.allowed) return deny(res, perm);

  const idx = memoryStore.integrations.findIndex(
    (i) => i.id === req.params.id && i.organizationId === req.auth!.organizationId,
  );
  if (idx === -1) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  const [removed] = memoryStore.integrations.splice(idx, 1);
  memoryStore.syncCursors = memoryStore.syncCursors.filter((c) => c.integrationId !== removed.id);
  memoryStore.appendAudit(
    req.auth!.user.id,
    req.auth!.user.defaultRole,
    'integration.github.disconnected',
    'org',
    req.auth!.organizationId,
    `Disconnected GitHub integration "${removed.projectTitle ?? removed.accountLogin}".`,
  );
  res.json({ deleted: true, id: removed.id });
});
