import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import { createApp } from '../app.js';
import { fetchAllGithubProjectItems, fetchGithubProjectItemByNodeId } from '../integrations/githubProjects.js';
import { memoryStore } from '../store/memoryStore.js';

function signWebhook(body: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

test('Phase 5B.8: Fake GitHub server handles success, 429 rate-limit, and upstream errors', async () => {
  let mode: 'ok' | '429' | '500' = 'ok';

  const fakeGh = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (mode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
        res.end(JSON.stringify({ message: 'rate limit exceeded' }));
        return;
      }
      if (mode === '500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'internal error' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'x-ratelimit-remaining': '4995' });
      res.end(
        JSON.stringify({
          data: {
            node: {
              id: 'PVTI_fake_1',
              isArchived: false,
              updatedAt: '2026-12-30T00:00:00Z',
              fieldValues: { nodes: [{ name: 'Todo', field: { name: 'Status' } }] },
              content: {
                __typename: 'Issue',
                title: 'Fake GH Issue',
                body: 'From fake server',
                url: 'https://github.com/org/repo/issues/1',
                repository: { nameWithOwner: 'org/repo', isPrivate: false },
                assignees: { nodes: [] },
                labels: { nodes: [{ name: 'test' }] },
              },
            },
          },
        }),
      );
    });
  });

  await new Promise<void>((resolve) => fakeGh.listen(0, '127.0.0.1', () => resolve()));
  const addr = fakeGh.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://api.github.com/graphql') {
      return origFetch(`http://127.0.0.1:${port}/graphql`, init);
    }
    return origFetch(input, init);
  };

  try {
    mode = 'ok';
    const item = await fetchGithubProjectItemByNodeId({ token: 'ghp_test', itemNodeId: 'PVTI_fake_1' });
    assert.equal(item?.title, 'Fake GH Issue');

    mode = '429';
    await assert.rejects(() => fetchAllGithubProjectItems({ token: 'ghp_test', projectNodeId: 'PVT_1' }), /429/);

    mode = '500';
    await assert.rejects(() => fetchGithubProjectItemByNodeId({ token: 'ghp_test', itemNodeId: 'PVTI_fake_1' }), /500/);
  } finally {
    globalThis.fetch = origFetch;
    await new Promise<void>((resolve, reject) => fakeGh.close((err) => (err ? reject(err) : resolve())));
  }
});

test('Phase 5B.8: Webhook endpoint rejects bad signature and deduplicates deliveries', async () => {
  const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
  process.env.GITHUB_WEBHOOK_SECRET = 'fake_srv_webhook_secret_5b';
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const deliv = `deliv-5b-${crypto.randomUUID()}`;
  const raw = JSON.stringify({ action: 'edited', projects_v2_item: { node_id: 'PVTI_x', project_node_id: 'PVT_none' } });

  try {
    const bad = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/github/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'projects_v2_item',
        'X-GitHub-Delivery': deliv,
        'X-Hub-Signature-256': 'sha256=' + 'f'.repeat(64),
      },
      body: raw,
    });
    assert.equal(bad.status, 401);

    const ok = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/github/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'projects_v2_item',
        'X-GitHub-Delivery': deliv,
        'X-Hub-Signature-256': signWebhook(raw, process.env.GITHUB_WEBHOOK_SECRET),
      },
      body: raw,
    });
    assert.equal(ok.status, 200);

    const dup = await fetch(`http://127.0.0.1:${port}/api/v1/integrations/github/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-GitHub-Event': 'projects_v2_item',
        'X-GitHub-Delivery': deliv,
        'X-Hub-Signature-256': signWebhook(raw, process.env.GITHUB_WEBHOOK_SECRET),
      },
      body: raw,
    });
    assert.equal(dup.status, 200);
    assert.equal(((await dup.json()) as { status?: string }).status, 'duplicate_ignored');
  } finally {
    memoryStore.webhookDeliveries.delete(`github:${deliv}`);
    if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});
