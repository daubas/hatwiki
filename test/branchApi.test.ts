import assert from 'node:assert/strict';
import test from 'node:test';

import { handleBranchDiffRequest, handleBranchPageRequest, readBranchDiff, readBranchPage, resolveBranchView, type BranchContext } from '../src/lib/branchApi.ts';
import type { BranchComparison, BranchRepository, RepositoryPage } from '../src/lib/editContracts.ts';
import { ApiError } from '../src/lib/httpErrors.ts';

const MAIN = 'a'.repeat(40);
const BRANCH = 'b'.repeat(40);
const MERGE_BASE = 'c'.repeat(40);
const ownRef = 'contrib/u-42/wiki';
const actor = { userId: 42, login: 'octo' };

const stablePage = '---\ntype: Question\ntitle: Existing\nstatus: stable\nstale_after: "2027-03-04"\nsources:\n  - id: yt-1\n    resource: https://www.youtube.com/watch?v=1\n    title: "Talk"\n  - id: private-1\n    resource: urn:growth-wiki:private:x\n    access: private\n    title: Private note\n---\n\n# Existing\n\nBody';
const draftPage = '---\ntype: Question\ntitle: New draft\nstatus: draft\n---\n\n# New draft\n';
const privatePage = '---\ntype: Question\ntitle: Secret\nvisibility: private\n---\nsecret';

function fakeRepository(options: { refs?: Record<string, string>; commits?: Record<string, Record<string, string>>; comparison?: BranchComparison } = {}) {
  const calls: string[] = [];
  const refs = options.refs ?? { main: MAIN, [ownRef]: BRANCH };
  const commits = options.commits ?? {
    [MAIN]: { 'questions/existing': stablePage, 'questions/secret': privatePage },
    [MERGE_BASE]: { 'questions/existing': stablePage },
    [BRANCH]: { 'questions/existing': stablePage.replace('Body', 'Branch body'), 'questions/new-draft': draftPage },
  };
  const repository: BranchRepository = {
    resolveRef: async (ref) => {
      calls.push(`resolve:${ref}`);
      return refs[ref] ?? null;
    },
    readPage: async (pageId, ref) => {
      calls.push(`read:${pageId}@${ref}`);
      const content = ref ? commits[ref]?.[pageId] : undefined;
      const page: RepositoryPage | null = content === undefined ? null : { sha: `blob:${ref?.slice(0, 1)}:${pageId}`, content };
      return page;
    },
    findRequestRevision: async () => null,
    commitPage: async () => { throw new Error('unexpected write'); },
    saveCandidate: async () => { throw new Error('unexpected write'); },
    ensureBranch: async () => { throw new Error('unexpected write'); },
    compare: async (base, head) => {
      calls.push(`compare:${base.slice(0, 1)}...${head.slice(0, 1)}`);
      return options.comparison ?? {
        aheadBy: 2,
        behindBy: 1,
        mergeBaseSha: MERGE_BASE,
        files: [
          { path: 'questions/existing.md', status: 'modified', additions: 1, deletions: 1 },
          { path: 'questions/new-draft.md', status: 'added', additions: 6, deletions: 0 },
          { path: 'candidates/questions/existing/req.md', status: 'added', additions: 3, deletions: 0 },
          { path: 'raw/private.md', status: 'added', additions: 3, deletions: 0 },
          { path: 'assets/logo.png', status: 'added', additions: 0, deletions: 0 },
        ],
      };
    },
  };
  return { repository, calls };
}

function context(repository: BranchRepository, overrides: Partial<BranchContext> = {}): BranchContext {
  return { repository, publicRef: 'main', contributorRef: ownRef, repositorySlug: 'daubas/growth-wiki-hitl', ...overrides };
}

function isApiError(code: string, status: number) {
  return (error: unknown) => error instanceof ApiError && error.code === code && error.status === status;
}

test('only main or the actor\'s own contributor branch can be viewed', () => {
  const { repository } = fakeRepository();
  const ctx = context(repository);
  assert.deepEqual(resolveBranchView(ctx, undefined), { requestedRef: ownRef, ref: ownRef, fallbackRef: 'main' });
  assert.deepEqual(resolveBranchView(ctx, 'mine'), { requestedRef: ownRef, ref: ownRef, fallbackRef: 'main' });
  assert.deepEqual(resolveBranchView(ctx, ownRef), { requestedRef: ownRef, ref: ownRef, fallbackRef: 'main' });
  assert.deepEqual(resolveBranchView(ctx, 'main'), { requestedRef: 'main', ref: 'main' });
  for (const ref of ['contrib/u-99/wiki', 'contrib/u-42/notes', 'wiki-live', 'refs/heads/main', MAIN]) {
    assert.throws(() => resolveBranchView(ctx, ref), isApiError('ref_forbidden', 403));
  }
  // off 模式：沒有個人分支，「我的分支」等同公開版。
  assert.deepEqual(resolveBranchView(context(repository, { contributorRef: null }), 'mine'), { requestedRef: 'main', ref: 'main' });
});

test('reads body, metadata and baseSha from one fixed commit of the personal branch', async () => {
  const { repository, calls } = fakeRepository();
  const page = await readBranchPage(context(repository), 'questions/existing', 'mine');

  assert.equal(page.ref, ownRef);
  assert.equal(page.requestedRef, ownRef);
  assert.equal(page.commitSha, BRANCH);
  assert.equal(page.baseSha, 'blob:b:questions/existing');
  assert.equal(page.status, 'stable');
  assert.equal(page.staleAfter, '2027-03-04');
  assert.equal(page.title, 'Existing');
  assert.deepEqual(page.citations, [
    { id: 'yt-1', resource: 'https://www.youtube.com/watch?v=1', title: 'Talk' },
    { id: 'private-1', resource: 'urn:growth-wiki:private:x', title: 'Private note', access: 'private' },
  ]);
  assert.match(page.markdown, /^\n# Existing\n\nBranch body$/);
  assert.equal(page.contributorBranchExists, true);
  // 讀檔一律用 commit sha，不用會移動的分支名稱。
  assert.ok(calls.includes(`read:questions/existing@${BRANCH}`));
  assert.equal(calls.some((call) => call === `read:questions/existing@${ownRef}`), false);
});

test('Q1: a new draft that only exists on the personal branch is readable there but not on main', async () => {
  const { repository } = fakeRepository();
  const page = await readBranchPage(context(repository), 'questions/new-draft', undefined);
  assert.equal(page.status, 'draft');
  assert.equal(page.ref, ownRef);
  assert.equal(page.content, draftPage);

  await assert.rejects(readBranchPage(context(repository), 'questions/new-draft', 'main'), (error: unknown) =>
    isApiError('page_not_found', 404)(error) && (error as ApiError).details.ref === 'main' && (error as ApiError).details.commitSha === MAIN);
});

test('falls back to main when the personal branch has not been created yet', async () => {
  const { repository } = fakeRepository({ refs: { main: MAIN } });
  const page = await readBranchPage(context(repository), 'questions/existing', 'mine');
  assert.equal(page.requestedRef, ownRef);
  assert.equal(page.ref, 'main');
  assert.equal(page.commitSha, MAIN);
  assert.equal(page.contributorBranchExists, false);
});

test('private or non-public files are reported as not found even when they exist', async () => {
  const { repository } = fakeRepository();
  await assert.rejects(readBranchPage(context(repository), 'questions/secret', 'main'), isApiError('page_not_found', 404));
  await assert.rejects(readBranchPage(context(repository), '../etc/passwd', 'main'), isApiError('invalid_input', 400));
});

test('the HTTP handler requires sign-in, never caches, and maps forbidden refs to 403', async () => {
  const { repository } = fakeRepository();
  const ctx = async () => context(repository);

  const anonymous = await handleBranchPageRequest(null, ctx, 'questions/existing', 'https://wiki.test/api/branch/page/questions/existing');
  assert.equal(anonymous.status, 401);

  const ok = await handleBranchPageRequest(actor, ctx, 'questions/existing', 'https://wiki.test/api/branch/page/questions/existing?ref=main');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  const body = await ok.json() as { ref: string; commitSha: string; baseSha: string };
  assert.deepEqual([body.ref, body.commitSha, body.baseSha], ['main', MAIN, 'blob:a:questions/existing']);

  const foreign = await handleBranchPageRequest(actor, ctx, 'questions/existing', 'https://wiki.test/api/branch/page/questions/existing?ref=contrib/u-99/wiki');
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('Cache-Control'), 'no-store');
  assert.equal((await foreign.json() as { error: string }).error, 'ref_forbidden');
});

test('diff lists only public wiki pages between main and the personal branch', async () => {
  const { repository, calls } = fakeRepository();
  const diff = await readBranchDiff(context(repository));

  assert.deepEqual(diff.base, { ref: 'main', commitSha: MAIN, exists: true });
  assert.deepEqual(diff.head, { ref: ownRef, commitSha: BRANCH, exists: true });
  assert.equal(diff.mergeBaseSha, MERGE_BASE);
  assert.equal(diff.aheadBy, 2);
  assert.equal(diff.behindBy, 1);
  assert.deepEqual(diff.files.map((file) => [file.pageId, file.status]), [
    ['questions/existing', 'modified'],
    ['questions/new-draft', 'added'],
  ]);
  assert.equal(diff.pullRequestUrl, 'https://github.com/daubas/growth-wiki-hitl/compare/main...contrib/u-42/wiki?expand=1');
  assert.ok(calls.includes('compare:a...b'));
});

test('per-file diff returns both sides from fixed commits (merge base vs. branch head)', async () => {
  const { repository } = fakeRepository();
  const diff = await readBranchDiff(context(repository), 'questions/new-draft');
  assert.deepEqual(diff.page?.base, { commitSha: MERGE_BASE, exists: false });
  assert.equal(diff.page?.head.exists, true);
  assert.equal(diff.page?.head.status, 'draft');
  assert.equal(diff.page?.head.content, draftPage);

  const modified = await readBranchDiff(context(repository), 'questions/existing');
  assert.equal(modified.page?.base.baseSha, 'blob:c:questions/existing');
  assert.match(modified.page?.head.content ?? '', /Branch body/);
});

test('diff without a personal branch is empty, and off mode has no diff', async () => {
  const { repository } = fakeRepository({ refs: { main: MAIN } });
  const diff = await readBranchDiff(context(repository));
  assert.deepEqual(diff, {
    base: { ref: 'main', commitSha: MAIN, exists: true },
    head: { ref: ownRef, commitSha: null, exists: false },
    mergeBaseSha: null,
    aheadBy: 0,
    behindBy: 0,
    files: [],
  });
  await assert.rejects(readBranchDiff(context(repository, { contributorRef: null })), isApiError('contributor_mode_disabled', 404));

  const response = await handleBranchDiffRequest(null, async () => context(repository), 'https://wiki.test/api/branch/diff');
  assert.equal(response.status, 401);
});
