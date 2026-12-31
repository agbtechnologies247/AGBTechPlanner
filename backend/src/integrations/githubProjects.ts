import crypto from 'node:crypto';
import { initialRank } from '../lexorank.js';
import { memoryStore } from '../store/memoryStore.js';
import type { ExternalLink, IntegrationConfig, Task } from '../types.js';

export interface GithubProjectSummary {
  nodeId: string;
  number: number;
  title: string;
  url: string;
  statusOptions: string[];
}

export interface GithubProjectItem {
  nodeId: string;
  contentType?: 'draft_issue' | 'issue' | 'pull_request';
  title?: string;
  body?: string;
  status?: string | null;
  assigneeLogins?: string[];
  labels?: string[];
  url?: string | null;
  repoFullName?: string | null;
  repoIsPrivate?: boolean;
  isArchived?: boolean;
  isDeleted?: boolean;
  updatedAt?: string;
}

interface RawGithubProjectItemNode {
  id: string;
  isArchived?: boolean;
  updatedAt?: string;
  fieldValues?: { nodes?: Array<{ name?: string; field?: { name?: string } }> };
  content?: {
    __typename?: string;
    title?: string;
    body?: string | null;
    url?: string | null;
    repository?: { nameWithOwner?: string; isPrivate?: boolean } | null;
    assignees?: { nodes?: Array<{ login: string }> } | null;
    labels?: { nodes?: Array<{ name: string }> } | null;
  } | null;
}

function parseGithubItemNode(node: RawGithubProjectItemNode): GithubProjectItem | null {
  const content = node.content;
  if (!content) return null;

  const hasStatusField = Boolean(
    node.fieldValues?.nodes?.some((f) => f.field?.name?.toLowerCase() === 'status' && typeof f.name === 'string'),
  );
  const statusVal = hasStatusField
    ? node.fieldValues!.nodes!.find((f) => f.field?.name?.toLowerCase() === 'status')?.name ?? null
    : undefined;

  const contentType: GithubProjectItem['contentType'] =
    content.__typename === 'PullRequest'
      ? 'pull_request'
      : content.__typename === 'DraftIssue'
        ? 'draft_issue'
        : content.__typename === 'Issue'
          ? 'issue'
          : undefined;

  return {
    nodeId: node.id,
    contentType,
    title: typeof content.title === 'string' && content.title.trim() ? content.title : undefined,
    body: typeof content.body === 'string' ? content.body : undefined,
    status: statusVal,
    assigneeLogins: Array.isArray(content.assignees?.nodes)
      ? content.assignees!.nodes!.map((a) => a.login)
      : undefined,
    labels: Array.isArray(content.labels?.nodes)
      ? content.labels!.nodes!.map((l) => l.name)
      : undefined,
    url: typeof content.url === 'string' ? content.url : undefined,
    repoFullName:
      content.repository && typeof content.repository.nameWithOwner === 'string'
        ? content.repository.nameWithOwner
        : undefined,
    repoIsPrivate:
      content.repository && typeof content.repository.isPrivate === 'boolean'
        ? content.repository.isPrivate
        : undefined,
    isArchived: typeof node.isArchived === 'boolean' ? node.isArchived : undefined,
    updatedAt: node.updatedAt,
  };
}

/**
 * Fetches a single GitHub ProjectV2Item by its GraphQL node ID.
 * Missing fields remain `undefined` so partial responses never clobber stored values.
 */
export async function fetchGithubProjectItemByNodeId(params: {
  token: string;
  itemNodeId: string;
}): Promise<GithubProjectItem | null> {
  const query = `
    query($itemId: ID!) {
      node(id: $itemId) {
        ... on ProjectV2Item {
          id
          isArchived
          updatedAt
          fieldValues(first: 20) {
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
                field { ... on ProjectV2FieldCommon { name } }
              }
            }
          }
          content {
            __typename
            ... on DraftIssue {
              title
              body
              assignees(first: 5) { nodes { login } }
            }
            ... on Issue {
              title
              body
              url
              repository { nameWithOwner isPrivate }
              assignees(first: 5) { nodes { login } }
              labels(first: 10) { nodes { name } }
            }
            ... on PullRequest {
              title
              body
              url
              repository { nameWithOwner isPrivate }
              assignees(first: 5) { nodes { login } }
              labels(first: 10) { nodes { name } }
            }
          }
        }
      }
    }
  `;

  const res = await fetch(GITHUB_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'AGBTech-Planner',
    },
    body: JSON.stringify({ query, variables: { itemId: params.itemNodeId } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error (${res.status})`);
  }

  const json = (await res.json()) as {
    data?: { node?: RawGithubProjectItemNode | null };
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '));
  }
  const node = json.data?.node;
  if (!node?.id) return null;
  return parseGithubItemNode(node);
}

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql';

export async function fetchGithubProjects(params: {
  token: string;
  accountType: 'organization' | 'personal';
  accountLogin: string;
}): Promise<{ projects: GithubProjectSummary[]; rateRemaining: number | null; rateResetAt: string | null }> {
  const rootField = params.accountType === 'organization' ? 'organization' : 'user';
  const query = `
    query($login: String!) {
      ${rootField}(login: $login) {
        projectsV2(first: 20) {
          nodes {
            id
            number
            title
            url
            fields(first: 20) {
              nodes {
                ... on ProjectV2SingleSelectField {
                  name
                  options { name }
                }
              }
            }
          }
        }
      }
    }
  `;

  const res = await fetch(GITHUB_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'AGBTech-Planner',
    },
    body: JSON.stringify({ query, variables: { login: params.accountLogin } }),
  });

  const rateRemaining = res.headers.get('x-ratelimit-remaining') ? Number(res.headers.get('x-ratelimit-remaining')) : null;
  const resetEpoch = res.headers.get('x-ratelimit-reset') ? Number(res.headers.get('x-ratelimit-reset')) : null;
  const rateResetAt = resetEpoch ? new Date(resetEpoch * 1000).toISOString() : null;

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error (${res.status}): ${await res.text().catch(() => '')}`);
  }

  const json = (await res.json()) as {
    data?: Record<string, { projectsV2?: { nodes?: Array<{ id: string; number: number; title: string; url: string; fields?: { nodes?: Array<{ name?: string; options?: Array<{ name: string }> }> } }> } }>;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '));
  }

  const nodes = json.data?.[rootField]?.projectsV2?.nodes ?? [];
  const projects: GithubProjectSummary[] = nodes.map((n) => {
    const statusField = n.fields?.nodes?.find((f) => f.name?.toLowerCase() === 'status' && Array.isArray(f.options));
    return {
      nodeId: n.id,
      number: n.number,
      title: n.title,
      url: n.url,
      statusOptions: statusField?.options?.map((o) => o.name) ?? ['Todo', 'In Progress', 'Done'],
    };
  });

  return { projects, rateRemaining, rateResetAt };
}

/**
 * Fetches all paginated items from a GitHub ProjectV2 via GraphQL cursor pagination.
 */
export async function fetchAllGithubProjectItems(params: {
  token: string;
  projectNodeId: string;
  maxPages?: number;
}): Promise<{ items: GithubProjectItem[]; rateRemaining: number | null; rateResetAt: string | null; endCursor: string | null }> {
  const query = `
    query($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id
              isArchived
              updatedAt
              fieldValues(first: 20) {
                nodes {
                  ... on ProjectV2ItemFieldSingleSelectValue {
                    name
                    field { ... on ProjectV2FieldCommon { name } }
                  }
                }
              }
              content {
                __typename
                ... on DraftIssue {
                  title
                  body
                  assignees(first: 5) { nodes { login } }
                }
                ... on Issue {
                  title
                  body
                  url
                  repository { nameWithOwner isPrivate }
                  assignees(first: 5) { nodes { login } }
                  labels(first: 10) { nodes { name } }
                }
                ... on PullRequest {
                  title
                  body
                  url
                  repository { nameWithOwner isPrivate }
                  assignees(first: 5) { nodes { login } }
                  labels(first: 10) { nodes { name } }
                }
              }
            }
          }
        }
      }
    }
  `;

  const items: GithubProjectItem[] = [];
  let after: string | null = null;
  let rateRemaining: number | null = null;
  let rateResetAt: string | null = null;
  const maxPages = params.maxPages ?? 10;

  for (let page = 0; page < maxPages; page++) {
    const res = await fetch(GITHUB_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'AGBTech-Planner',
      },
      body: JSON.stringify({ query, variables: { projectId: params.projectNodeId, after } }),
    });
    rateRemaining = res.headers.get('x-ratelimit-remaining') ? Number(res.headers.get('x-ratelimit-remaining')) : rateRemaining;
    const resetEpoch = res.headers.get('x-ratelimit-reset') ? Number(res.headers.get('x-ratelimit-reset')) : null;
    rateResetAt = resetEpoch ? new Date(resetEpoch * 1000).toISOString() : rateResetAt;

    if (!res.ok) throw new Error(`GitHub GraphQL error (${res.status})`);
    const json = (await res.json()) as {
      data?: {
        node?: {
          items?: {
            pageInfo?: { hasNextPage: boolean; endCursor: string | null };
            nodes?: Array<{
              id: string;
              isArchived: boolean;
              updatedAt: string;
              fieldValues?: { nodes?: Array<{ name?: string; field?: { name?: string } }> };
              content?: {
                __typename?: string;
                title?: string;
                body?: string;
                url?: string;
                repository?: { nameWithOwner: string; isPrivate: boolean };
                assignees?: { nodes?: Array<{ login: string }> };
                labels?: { nodes?: Array<{ name: string }> };
              };
            }>;
          };
        };
      };
      errors?: Array<{ message: string }>;
    };
    if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));

    const conn = json.data?.node?.items;
    for (const node of conn?.nodes ?? []) {
      const content = node.content;
      if (!content?.title) continue;
      const statusVal =
        node.fieldValues?.nodes?.find((f) => f.field?.name?.toLowerCase() === 'status')?.name ?? null;
      const contentType: GithubProjectItem['contentType'] =
        content.__typename === 'PullRequest'
          ? 'pull_request'
          : content.__typename === 'DraftIssue'
            ? 'draft_issue'
            : 'issue';

      items.push({
        nodeId: node.id,
        contentType,
        title: content.title,
        body: content.body ?? '',
        status: statusVal,
        assigneeLogins: content.assignees?.nodes?.map((a) => a.login) ?? [],
        labels: content.labels?.nodes?.map((l) => l.name) ?? [],
        url: content.url ?? null,
        repoFullName: content.repository?.nameWithOwner ?? null,
        repoIsPrivate: Boolean(content.repository?.isPrivate),
        isArchived: Boolean(node.isArchived),
        updatedAt: node.updatedAt,
      });
    }

    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }

  return { items, rateRemaining, rateResetAt, endCursor: after };
}

function hashItem(item: GithubProjectItem): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ title: item.title, body: item.body, status: item.status, labels: item.labels, isArchived: item.isArchived, assignees: item.assigneeLogins }))
    .digest('hex');
}

/**
 * Idempotent one-way read-only sync engine.
 * Importing or syncing the same GitHub node IDs twice NEVER creates duplicates.
 * Archived/deleted remote items are cleanly flagged / soft-deleted without destroying history.
 */
export function applyGithubItemsIdempotently(params: {
  integration: IntegrationConfig;
  targetProjectId: string;
  targetBoardId: string;
  actorUserId: string;
  items: GithubProjectItem[];
  markMissingAsDeleted?: boolean;
}): { created: number; updated: number; archived: number; deleted: number; unchanged: number } {
  const { integration, targetProjectId, targetBoardId, actorUserId, items, markMissingAsDeleted = false } = params;
  const project = memoryStore.projects.find((p) => p.id === targetProjectId);
  const board = memoryStore.boards.find((b) => b.id === targetBoardId);
  if (!project || !board) throw new Error('Target project or board not found');

  let created = 0;
  let updated = 0;
  let archived = 0;
  let deleted = 0;
  let unchanged = 0;
  const seenNodeIds = new Set<string>();
  const now = new Date().toISOString();

  for (const item of items) {
    seenNodeIds.add(item.nodeId);
    const existingLink = memoryStore.externalLinks.find(
      (l) => l.integrationId === integration.id && l.externalNodeId === item.nodeId,
    );

    const resolveMappedCol = (status: string | null | undefined): string | undefined => {
      if (!status) return undefined;
      return (
        integration.statusColumnMap[status] ||
        board.columns.find((c) => c.name.toLowerCase() === status.toLowerCase())?.id
      );
    };
    const mappedColId = resolveMappedCol(item.status);
    const mappedUserId = item.assigneeLogins
      ? item.assigneeLogins.map((login) => integration.loginUserMap[login]).find(Boolean) ?? null
      : undefined;

    if (existingLink) {
      const task = memoryStore.tasks.find((t) => t.id === existingLink.internalId);
      if (item.isDeleted) {
        existingLink.isDeleted = true;
        existingLink.updatedAt = now;
        if (task && !task.deletedAt) {
          task.deletedAt = now;
          task.version++;
          task.updatedAt = now;
          deleted++;
        }
        continue;
      }

      const nextIsArchived = item.isArchived !== undefined ? item.isArchived : existingLink.isArchived;
      const itemHash = hashItem({
        nodeId: item.nodeId,
        title: item.title ?? task?.title,
        body: item.body ?? task?.description,
        status: item.status !== undefined ? item.status : undefined,
        labels: item.labels,
        isArchived: nextIsArchived,
        assigneeLogins: item.assigneeLogins,
        url: item.url,
        repoIsPrivate: item.repoIsPrivate,
      });

      if (existingLink.lastHash === itemHash && existingLink.isArchived === nextIsArchived && !existingLink.isDeleted) {
        unchanged++;
        continue;
      }
      if (task) {
        // Only apply real, present fields — a missing field must never overwrite a stored one.
        if (item.title !== undefined && item.title.trim()) task.title = item.title;
        if (item.body !== undefined) task.description = item.body;
        if (mappedColId !== undefined) task.columnId = mappedColId;
        if (mappedUserId) task.assigneeId = mappedUserId;
        if (item.labels !== undefined) {
          const typeTag =
            (item.contentType ?? task.externalType) === 'pull_request'
              ? 'pr'
              : (item.contentType ?? task.externalType) === 'draft_issue'
                ? 'draft'
                : 'github';
          task.labels = Array.from(new Set([...item.labels, typeTag]));
        }
        if (item.repoIsPrivate !== undefined) task.isPrivateExternal = item.repoIsPrivate;
        if (item.url !== undefined) task.externalUrl = item.url;
        if (item.contentType !== undefined) task.externalType = item.contentType;
        if (item.isArchived !== undefined) {
          task.deletedAt = item.isArchived ? now : null;
        }
        task.version++;
        task.updatedAt = now;
      }
      existingLink.isArchived = nextIsArchived;
      existingLink.isDeleted = false;
      if (item.repoIsPrivate !== undefined) existingLink.repoIsPrivate = item.repoIsPrivate;
      if (item.url !== undefined) existingLink.externalUrl = item.url;
      if (item.repoFullName !== undefined) existingLink.repoFullName = item.repoFullName;
      existingLink.lastHash = itemHash;
      if (item.updatedAt) existingLink.remoteUpdatedAt = item.updatedAt;
      existingLink.updatedAt = now;
      if (item.isArchived) archived++;
      else updated++;
      continue;
    }

    if (item.isDeleted || !item.title) continue;

    const createColId = mappedColId ?? board.columns[0].id;
    const createContentType = item.contentType ?? 'issue';
    const createLabels = item.labels ?? [];
    const createArchived = Boolean(item.isArchived);
    const createPrivate = Boolean(item.repoIsPrivate);
    const itemHash = hashItem({
      nodeId: item.nodeId,
      title: item.title,
      body: item.body ?? '',
      status: item.status,
      labels: createLabels,
      isArchived: createArchived,
      assigneeLogins: item.assigneeLogins ?? [],
      url: item.url ?? null,
      repoIsPrivate: createPrivate,
    });

    // Create new task & external link atomically (never collide with existing task_key numbers)
    const maxSeq = memoryStore.tasks
      .filter((t) => t.projectId === targetProjectId)
      .reduce((max, t) => {
        const m = t.taskKey.match(/-(\d+)$/);
        return m ? Math.max(max, Number(m[1])) : max;
      }, 100);
    const seq = maxSeq + 1;
    const taskId = `task-gh-${crypto.randomUUID().slice(0, 8)}`;
    const newTask: Task = {
      id: taskId,
      organizationId: integration.organizationId,
      projectId: targetProjectId,
      boardId: targetBoardId,
      columnId: createColId,
      taskKey: `${project.code}-${seq}`,
      title: item.title,
      description: item.body ?? '',
      assigneeId: mappedUserId ?? null,
      reporterId: actorUserId,
      priority: 'medium',
      startDate: now.slice(0, 10),
      dueDate: '',
      labels: Array.from(new Set([...createLabels, createContentType === 'pull_request' ? 'pr' : createContentType === 'draft_issue' ? 'draft' : 'github'])),
      estimateHours: 0,
      loggedHours: 0,
      positionRank: initialRank(memoryStore.tasks.filter((t) => t.columnId === createColId).length),
      subtasks: [],
      blockingIds: [],
      blockedByIds: [],
      attachments: item.url
        ? [{ id: `att-gh-${crypto.randomUUID().slice(0, 6)}`, name: `GitHub ${createContentType.replace('_', ' ')}`, url: item.url, kind: 'link', avScanStatus: 'clean', uploadedAt: now }]
        : [],
      comments: [],
      activity: [{ id: `act-gh-${crypto.randomUUID().slice(0, 6)}`, actorId: actorUserId, message: `Imported from GitHub (${createContentType})`, createdAt: now }],
      reviewStatus: 'none',
      version: 1,
      createdAt: now,
      updatedAt: now,
      deletedAt: createArchived ? now : null,
      isPrivateExternal: createPrivate,
      externalUrl: item.url ?? null,
      externalType: createContentType,
    };
    memoryStore.tasks.push(newTask);

    const link: ExternalLink = {
      id: `ext-${crypto.randomUUID().slice(0, 8)}`,
      organizationId: integration.organizationId,
      integrationId: integration.id,
      externalType: createContentType,
      externalNodeId: item.nodeId,
      externalUrl: item.url ?? null,
      repoFullName: item.repoFullName ?? null,
      repoIsPrivate: createPrivate,
      internalType: 'task',
      internalId: taskId,
      isArchived: createArchived,
      isDeleted: false,
      remoteUpdatedAt: item.updatedAt ?? now,
      lastHash: itemHash,
      createdAt: now,
      updatedAt: now,
    };
    memoryStore.externalLinks.push(link);
    if (createArchived) archived++;
    created++;
  }

  // Mark missing items deleted when doing a full resync
  if (markMissingAsDeleted) {
    for (const link of memoryStore.externalLinks) {
      if (link.integrationId !== integration.id || link.isDeleted) continue;
      if (!seenNodeIds.has(link.externalNodeId)) {
        link.isDeleted = true;
        link.updatedAt = now;
        const task = memoryStore.tasks.find((t) => t.id === link.internalId);
        if (task && !task.deletedAt) {
          task.deletedAt = now;
          deleted++;
        }
      }
    }
  }

  integration.lastSyncedAt = now;
  integration.updatedAt = now;
  return { created, updated, archived, deleted, unchanged };
}
