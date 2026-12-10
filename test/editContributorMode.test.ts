import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryReceiptStore } from '../src/lib/d1ReceiptStore.ts';
import { NEW_PAGE_BASE_SHA, StalePageError, type EditPageInput, type EditReceiptStore, type RepositoryPage, type WikiRepository } from '../src/lib/editContracts.ts';
import { createEditPageService, isDraftCreatablePageId } from '../src/lib/editPageService.ts';
import { ApiError, GitHubRateLimitError } from '../src/lib/httpErrors.ts';

const actor = { userId: 42, login: 'octo' };
const ownRef = 'contrib/u-42/wiki';

function markdown(status = 'draft', body = 'Body') {
  return `---\ntype: Question\ntitle: Test page\nstatus: ${status}\n---\n\n# Test page\n\n${body}\n`;
}

type FakeOptions = {
  files?: Record<string, string>;
  recovered?: { kind: 'page' | 'candidate'; revision: string } | null;
  commitError?: Error;
};

/** 分支 head 的檔案 + 每個 revision 的快照；記錄每次呼叫。 */
function fakeRepository(options: FakeOptions = {}) {
  const calls: string[] = [];
  let counter = 0;
  const head = new Map<string, RepositoryPage>(Object.entries(options.files ?? {}).map(([pageId, content]) => [pageId, { sha: `blob-${pageId}-0`, content }]));
  const revisions = new Map<string, Map<string, RepositoryPage>>();
  const commits: Array<Record<string, unknown>> = [];
  const repository: WikiRepository = {
    readPage: async (pageId, ref) => {
      calls.push(`read:${pageId}:${ref ?? 'default'}`);
      if (ref && revisions.has(ref)) return revisions.get(ref)?.get(pageId) ?? null;
      return head.get(pageId) ?? null;
    },
    findRequestRevision: async (pageId, requestId, _identity, ref) => {
      calls.push(`find:${pageId}:${requestId}:${ref ?? 'default'}`);
      return options.recovered ?? null;
    },
    commitPage: async (input) => {
      calls.push(`commit:${input.pageId}:${input.ref ?? 'default'}:${input.baseSha ?? 'create'}`);
      commits.push(input);
      if (options.commitError) throw options.commitError;
      counter += 1;
      const revision = `rev-${counter}`;
      head.set(input.pageId, { sha: `blob-${counter}`, content: input.content });
      revisions.set(revision, new Map(head));
      return { revision };
    },
    saveCandidate: async (input) => {
      calls.push(`candidate:${input.pageId}`);
      return { revision: 'candidate-should-not-exist' };
    },
  };
  return { repository, calls, head, revisions, commits };
}

function trackingReceipts(base: EditReceiptStore = createMemoryReceiptStore()) {
  const calls: string[] = [];
  const store: EditReceiptStore & { failNextPut?: boolean } = {
    get: async (requestId) => base.get(requestId),
    claim: async (requestId, binding) => {
      const claim = await base.claim(requestId, binding);
      calls.push(`claim:${claim.status}`);
      return claim;
    },
    put: async (receipt, binding, token) => {
      if (store.failNextPut) {
        store.failNextPut = false;
        calls.push('put:failed');
        throw new Error('d1_unavailable');
      }
      calls.push(`put:${receipt.status}`);
      await base.put(receipt, binding, token);
    },
    release: async (requestId, token) => {
      calls.push('release');
      await base.release?.(requestId, token);
    },
  };
  return { store, calls };
}

function service(repository: WikiRepository, receipts: EditReceiptStore) {
  return createEditPageService({
    repository,
    receipts,
    policy: { protectedPaths: ['policies/**'], largeEditThreshold: 50_000 },
    branchMode: 'contributor',
  });
}

function input(overrides: Partial<EditPageInput> = {}): EditPageInput {
  return {
    requestId: 'request-1',
    pageId: 'questions/existing',
    baseSha: 'blob-questions/existing-0',
    content: markdown('draft', 'Updated'),
    reason: 'Clarify',
    ref: ownRef,
    ...overrides,
  };
}

async function rejectsWith(promise: Promise<unknown>, code: string, status: number, details: Record<string, unknown> = {}) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ApiError, `expected ApiError, got ${error}`);
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    for (const [key, value] of Object.entries(details)) assert.deepEqual(error.details[key], value);
    return true;
  });
}

test('F1: contributor mode refuses a missing ref or main before touching Git or receipts', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const receipts = trackingReceipts();
  const edit = service(repository, receipts.store);

  await rejectsWith(edit.edit(actor, input({ ref: undefined })), 'main_write_forbidden', 403, { ref: null, allowedRef: ownRef });
  await rejectsWith(edit.edit(actor, input({ ref: 'main' })), 'main_write_forbidden', 403, { ref: 'main', allowedRef: ownRef });
  assert.deepEqual(calls, []);
  assert.deepEqual(receipts.calls, []);
});

test('F1: contributor mode refuses another user\'s branch and other topics of the same user', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const edit = service(repository, trackingReceipts().store);

  for (const ref of ['contrib/u-99/wiki', 'contrib/u-42/notes', 'contrib/u-420/wiki']) {
    await rejectsWith(edit.edit(actor, input({ ref })), 'write_ref_forbidden', 403, { ref, allowedRef: ownRef });
  }
  assert.deepEqual(calls, []);
});

test('F2: contributor mode only accepts public Markdown (frontmatter, not private, not raw/ or candidates/)', async () => {
  const { repository, calls } = fakeRepository();
  const edit = service(repository, trackingReceipts().store);
  const privatePage = '---\ntype: Question\ntitle: Secret\nvisibility: private\nstatus: draft\n---\nsecret';

  for (const bad of [
    input({ content: 'no frontmatter' }),
    input({ content: privatePage }),
    input({ pageId: 'raw/transcript', content: markdown() }),
    input({ pageId: 'candidates/questions/existing/request-1', content: markdown() }),
  ]) {
    await rejectsWith(edit.edit(actor, bad), 'non_public_page', 400);
  }
  assert.deepEqual(calls, []);
});

test('commits an edit to the actor\'s own branch as pending_live', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const receipts = trackingReceipts();
  const result = await service(repository, receipts.store).edit(actor, input());

  assert.deepEqual(result, { requestId: 'request-1', status: 'pending_live', revision: 'rev-1' });
  assert.deepEqual(calls, [
    `find:questions/existing:request-1:${ownRef}`,
    `read:questions/existing:${ownRef}`,
    `commit:questions/existing:${ownRef}:blob-questions/existing-0`,
    'read:questions/existing:rev-1',
  ]);
  assert.deepEqual(receipts.calls, ['claim:claimed', 'put:pending_live']);
});

test('F8: a stale baseSha returns a 409-style conflict without writing candidates/', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const memory = createMemoryReceiptStore();
  const receipts = trackingReceipts(memory);
  const edit = service(repository, receipts.store);

  const result = await edit.edit(actor, input({ baseSha: 'blob-outdated' }));
  assert.deepEqual(result, { requestId: 'request-1', status: 'conflict', currentBaseSha: 'blob-questions/existing-0' });
  assert.equal(calls.some((call) => call.startsWith('candidate:') || call.startsWith('commit:')), false);
  // 收據只記錄衝突本身（不含 candidateRevision 與當次的 currentBaseSha），同一 requestId 重送得到同一結果。
  assert.deepEqual(await memory.get('request-1'), { requestId: 'request-1', status: 'conflict', actorUserId: 42, pageId: 'questions/existing', inputSha256: (await memory.get('request-1'))?.inputSha256 });
  assert.deepEqual(await edit.edit(actor, input({ baseSha: 'blob-outdated' })), { requestId: 'request-1', status: 'conflict' });
});

test('F8: a Git stale-write race also returns a conflict with the latest baseSha and no candidate', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/existing': markdown() }, commitError: new StalePageError() });
  const result = await service(repository, trackingReceipts().store).edit(actor, input());

  assert.deepEqual(result, { requestId: 'request-1', status: 'conflict', currentBaseSha: 'blob-questions/existing-0' });
  assert.equal(calls.filter((call) => call.startsWith('candidate:')).length, 0);
});

test('Q1: creates a status: draft page in a whitelisted directory without a base sha', async () => {
  const { repository, calls, commits } = fakeRepository();
  const content = markdown('draft', 'Fresh question');
  const result = await service(repository, trackingReceipts().store).edit(actor, input({
    pageId: 'questions/new-question',
    baseSha: NEW_PAGE_BASE_SHA,
    content,
  }));

  assert.deepEqual(result, { requestId: 'request-1', status: 'pending_live', revision: 'rev-1' });
  assert.deepEqual(calls, [
    `find:questions/new-question:request-1:${ownRef}`,
    `read:questions/new-question:${ownRef}`,
    `commit:questions/new-question:${ownRef}:create`,
    'read:questions/new-question:rev-1',
  ]);
  assert.equal('baseSha' in commits[0], false);
  // 新建頁讀回：分支 head 上可讀到這份 draft。
  assert.equal((await repository.readPage('questions/new-question', ownRef))?.content, content);
});

test('Q1: new pages must stay inside questions/, cases/, platforms/ or strategies/ and start as draft', async () => {
  const { repository, calls } = fakeRepository();
  const edit = service(repository, trackingReceipts().store);
  const create = (pageId: string, content = markdown('draft')) => edit.edit(actor, input({ pageId, baseSha: NEW_PAGE_BASE_SHA, content }));

  for (const pageId of ['guides/new-page', 'policies/new', 'overview-2', 'questions', 'questions/Upper-Case', 'questions/index', 'notes/questions/x']) {
    await rejectsWith(create(pageId), 'new_page_forbidden', 403, { reason: 'directory_not_allowed' });
  }
  for (const status of ['stable', 'deprecated', '']) {
    const content = status ? markdown(status) : '---\ntype: Question\ntitle: No status\n---\nBody';
    await rejectsWith(create('cases/new-case', content), 'new_page_forbidden', 403, { reason: 'status_must_be_draft' });
  }
  assert.deepEqual(calls, []);
  for (const pageId of ['questions/a', 'cases/b-1', 'platforms/youtube/new-signal', 'strategies/x']) assert.equal(isDraftCreatablePageId(pageId), true);
});

test('Q1: page creation is refused outside contributor mode', async () => {
  const { repository } = fakeRepository();
  const edit = createEditPageService({ repository, receipts: trackingReceipts().store, policy: { protectedPaths: [], largeEditThreshold: 1000 } });
  await rejectsWith(edit.edit(actor, input({ pageId: 'questions/new', baseSha: NEW_PAGE_BASE_SHA, ref: undefined })), 'new_page_forbidden', 403, { reason: 'contributor_mode_required' });
});

test('Q1: creating over an existing path is a 409 page_exists and releases the request lease', async () => {
  const { repository, calls } = fakeRepository({ files: { 'questions/taken': markdown() } });
  const receipts = trackingReceipts();
  const edit = service(repository, receipts.store);

  await rejectsWith(edit.edit(actor, input({ pageId: 'questions/taken', baseSha: NEW_PAGE_BASE_SHA })), 'page_exists', 409, { currentBaseSha: 'blob-questions/taken-0' });
  assert.equal(calls.some((call) => call.startsWith('commit:')), false);
  assert.deepEqual(receipts.calls, ['claim:claimed', 'release']);
  // 租約已釋放：同一個 requestId 可立即重試，而不是卡在 request_in_progress。
  await rejectsWith(edit.edit(actor, input({ pageId: 'questions/taken', baseSha: NEW_PAGE_BASE_SHA })), 'page_exists', 409);
});

test('F8 recovery_head_advanced: Git commit landed, D1 receipt failed, and the branch moved on', async () => {
  const { repository, head } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const receipts = trackingReceipts();
  const edit = service(repository, receipts.store);

  // 第一次：Git 提交成功，但 D1 收據寫入失敗。
  receipts.store.failNextPut = true;
  await assert.rejects(edit.edit(actor, input()), /d1_unavailable/);
  assert.deepEqual(receipts.calls, ['claim:claimed', 'put:failed', 'release']);

  // 之後有人在同一分支再改了這頁，head 前進。
  head.set('questions/existing', { sha: 'blob-someone-else', content: markdown('draft', 'Later edit') });

  // 重送同一個 requestId：找到已提交的 commit，但 head 已不是這份內容 → 可操作的 409。
  const recovering = service({
    ...repository,
    findRequestRevision: async () => ({ kind: 'page', revision: 'rev-1' }),
  }, receipts.store);
  await rejectsWith(recovering.edit(actor, input()), 'recovery_head_advanced', 409, {
    requestId: 'request-1',
    revision: 'rev-1',
    currentBaseSha: 'blob-someone-else',
    ref: ownRef,
    recovery: 'reload_and_resubmit_with_new_request_id',
  });
  assert.deepEqual(receipts.calls.slice(-2), ['claim:claimed', 'release']);
});

test('F8 recovery: when the head still matches, the retry completes the missing receipt without a second commit', async () => {
  const { repository, commits } = fakeRepository({ files: { 'questions/existing': markdown() } });
  const receipts = trackingReceipts();
  const edit = service(repository, receipts.store);

  receipts.store.failNextPut = true;
  await assert.rejects(edit.edit(actor, input()), /d1_unavailable/);
  const retry = service({ ...repository, findRequestRevision: async () => ({ kind: 'page', revision: 'rev-1' }) }, receipts.store);
  assert.deepEqual(await retry.edit(actor, input()), { requestId: 'request-1', status: 'pending_live', revision: 'rev-1' });
  assert.equal(commits.length, 1);
});

test('F6: a GitHub rate limit during the write releases the lease so the same draft can be retried', async () => {
  const { repository } = fakeRepository({ files: { 'questions/existing': markdown() }, commitError: new GitHubRateLimitError(30) });
  const receipts = trackingReceipts();
  const edit = service(repository, receipts.store);

  await assert.rejects(edit.edit(actor, input()), (error: unknown) => error instanceof GitHubRateLimitError && error.retryAfter === 30);
  assert.deepEqual(receipts.calls, ['claim:claimed', 'release']);
  await assert.rejects(edit.edit(actor, input()), GitHubRateLimitError);
  assert.deepEqual(receipts.calls.slice(-2), ['claim:claimed', 'release']);
});

test('memory receipt store keeps the D1 claim semantics', async () => {
  const store = createMemoryReceiptStore();
  const binding = { actorUserId: 1, pageId: 'questions/a', inputSha256: 'a'.repeat(64) };
  const first = await store.claim('r1', binding);
  assert.equal(first.status, 'claimed');
  assert.deepEqual(await store.claim('r1', binding), { status: 'in_progress' });
  assert.deepEqual(await store.claim('r1', { ...binding, actorUserId: 2 }), { status: 'conflict' });
  await assert.rejects(store.put({ requestId: 'r1', status: 'committed' }, binding, 'wrong-token'), /request_conflict/);
  if (first.status !== 'claimed') throw new Error('unreachable');
  await store.release?.('r1', first.token);
  const second = await store.claim('r1', binding);
  assert.equal(second.status, 'claimed');
});
