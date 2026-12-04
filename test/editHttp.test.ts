import assert from 'node:assert/strict';
import test from 'node:test';

import { NEW_PAGE_BASE_SHA } from '../src/lib/editContracts.ts';
import { handleEditRequest, withEditLinks } from '../src/lib/editHttp.ts';
import { ApiError, GitHubRateLimitError } from '../src/lib/httpErrors.ts';

const body = {
  requestId: 'request-web-1',
  pageId: 'concepts/hatwiki',
  baseSha: 'blob-before',
  content: '# Updated',
  reason: 'Clarify the page',
  authorizationConfirmed: true,
};

test('requires a signed-in actor and an explicit publication authorization', async () => {
  let calls = 0;
  const edit = async () => {
    calls += 1;
    return { requestId: 'unused', status: 'committed' as const };
  };

  const anonymous = await handleEditRequest(new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify(body) }), null, edit);
  const unconfirmed = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify({ ...body, authorizationConfirmed: false }) }),
    { userId: 7, login: 'octo' },
    edit,
  );

  assert.equal(anonymous.status, 401);
  assert.equal(unconfirmed.status, 400);
  assert.deepEqual(await unconfirmed.json(), { error: 'authorization_required' });
  assert.equal(calls, 0);
});

test('passes only the edit contract to the service and returns its receipt', async () => {
  const calls: unknown[] = [];
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify({ ...body, ignored: 'value', sourceTaskId: 'task-1' }) }),
    { userId: 7, login: 'octo' },
    async (actor, input) => {
      calls.push(actor, input);
      return { requestId: input.requestId, status: 'committed', revision: 'commit-1' };
    },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { requestId: 'request-web-1', status: 'committed', revision: 'commit-1' });
  assert.deepEqual(calls, [
    { userId: 7, login: 'octo' },
    {
      requestId: 'request-web-1',
      pageId: 'concepts/hatwiki',
      baseSha: 'blob-before',
      content: '# Updated',
      reason: 'Clarify the page',
    },
  ]);
});

test('rejects a client-provided main or foreign ref instead of silently rewriting it', async () => {
  let calls = 0;
  const edit = async () => {
    calls += 1;
    return { requestId: 'unused', status: 'committed' as const };
  };
  const cases: Array<[unknown, string, string | undefined]> = [
    ['main', 'main_write_forbidden', 'contrib/u-7/wiki'],
    ['contrib/u-999/wiki', 'write_ref_forbidden', 'contrib/u-7/wiki'],
    ['contrib/u-7/other', 'write_ref_forbidden', 'contrib/u-7/wiki'],
    ['contrib/u-7/wiki', 'write_ref_forbidden', undefined],
  ];
  for (const [ref, error, writeRef] of cases) {
    const response = await handleEditRequest(
      new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify({ ...body, ref }) }),
      { userId: 7, login: 'octo' },
      edit,
      { writeRef },
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json() as { error: string }).error, error);
  }
  assert.equal(calls, 0);
});

test('accepts a client ref only when it equals the server-chosen branch, and never forwards it', async () => {
  let received: unknown;
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify({ ...body, ref: 'contrib/u-7/wiki' }) }),
    { userId: 7, login: 'octo' },
    async (_actor, input) => {
      received = input;
      return { requestId: input.requestId, status: 'pending_live', revision: 'commit-1' };
    },
    { writeRef: 'contrib/u-7/wiki' },
  );

  assert.equal(response.status, 200);
  assert.deepEqual(received, {
    requestId: 'request-web-1',
    pageId: 'concepts/hatwiki',
    baseSha: 'blob-before',
    content: '# Updated',
    reason: 'Clarify the page',
  });
});

test('maps baseSha null to the explicit new-page marker', async () => {
  let received: { baseSha?: string } = {};
  await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify({ ...body, baseSha: null }) }),
    { userId: 7, login: 'octo' },
    async (_actor, input) => {
      received = input;
      return { requestId: input.requestId, status: 'pending_live', revision: 'commit-1' };
    },
  );
  assert.equal(received.baseSha, NEW_PAGE_BASE_SHA);
});

test('returns a conflict receipt as HTTP 409 so the client keeps its draft', async () => {
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify(body) }),
    { userId: 7, login: 'octo' },
    async (_actor, input) => ({ requestId: input.requestId, status: 'conflict', currentBaseSha: 'blob-now' }),
  );
  assert.equal(response.status, 409);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { error: 'edit_conflict', requestId: 'request-web-1', status: 'conflict', currentBaseSha: 'blob-now' });
});

test('maps GitHub rate limiting to HTTP 429 with Retry-After', async () => {
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify(body) }),
    { userId: 7, login: 'octo' },
    async () => { throw new GitHubRateLimitError(42); },
  );
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '42');
  assert.deepEqual(await response.json(), { error: 'github_rate_limited', retryAfter: 42 });
});

test('maps structured service errors to their status and details', async () => {
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: JSON.stringify(body) }),
    { userId: 7, login: 'octo' },
    async () => { throw new ApiError('recovery_head_advanced', 409, { revision: 'commit-1', currentBaseSha: 'blob-2' }); },
  );
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: 'recovery_head_advanced', revision: 'commit-1', currentBaseSha: 'blob-2' });
});

test('rejects malformed JSON without invoking the edit service', async () => {
  let calls = 0;
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', { method: 'POST', body: '{' }),
    { userId: 7, login: 'octo' },
    async () => {
      calls += 1;
      return { requestId: 'unused', status: 'committed' };
    },
  );

  assert.equal(response.status, 400);
  assert.equal(calls, 0);
});

test('rejects non-object JSON without invoking the edit service', async () => {
  let calls = 0;
  for (const payload of ['null', '[]']) {
    const response = await handleEditRequest(
      new Request('https://hatwiki.test/api/edit', { method: 'POST', body: payload }),
      { userId: 7, login: 'octo' },
      async () => {
        calls += 1;
        return { requestId: 'unused', status: 'committed' };
      },
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_input' });
  }
  assert.equal(calls, 0);
});

test('rejects a cross-origin edit before parsing it', async () => {
  let calls = 0;
  const response = await handleEditRequest(
    new Request('https://hatwiki.test/api/edit', {
      method: 'POST',
      headers: { Origin: 'https://attacker.test' },
      body: JSON.stringify(body),
    }),
    { userId: 7, login: 'octo' },
    async () => {
      calls += 1;
      return { requestId: 'unused', status: 'committed' };
    },
  );

  assert.equal(response.status, 403);
  assert.equal(calls, 0);
});

test('adds public page and GitHub revision links to edit receipts', () => {
  assert.deepEqual(
    withEditLinks({ requestId: 'r1', status: 'conflict', candidateRevision: 'commit-1' }, 'concepts/hat wiki', 'https://hatwiki.test/api/edit', 'daubas/webmcp-okf'),
    {
      requestId: 'r1',
      status: 'conflict',
      candidateRevision: 'commit-1',
      pageUrl: 'https://hatwiki.test/wiki/concepts/hat%20wiki',
      revisionUrl: 'https://github.com/daubas/webmcp-okf/commit/commit-1',
    },
  );
});

test('maps idempotency conflicts to HTTP 409', async () => {
  for (const code of ['request_conflict', 'request_in_progress', 'recovery_head_advanced']) {
    const response = await handleEditRequest(new Request('https://hatwiki.test/api/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { userId: 7, login: 'octo' }, async () => { throw new Error(code); });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: code });
  }
});
