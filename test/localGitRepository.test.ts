import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readBranchDiff, readBranchPage } from '../src/lib/branchApi.ts';
import { createMemoryReceiptStore } from '../src/lib/d1ReceiptStore.ts';
import { NEW_PAGE_BASE_SHA, StalePageError } from '../src/lib/editContracts.ts';
import { createEditPageService } from '../src/lib/editPageService.ts';
import { LOCAL_DEV_ACTOR, LOCAL_DEV_BRANCH, LOCAL_DEV_PUBLIC_REF } from '../src/lib/localDevMode.ts';
import { createLocalGitRepository } from '../src/lib/localGitRepository.ts';
import { contributorWikiBranchFor, isContributorBranch } from '../src/lib/wikiRepositoryConfig.ts';

const existing = '---\ntype: Question\ntitle: Existing\nstatus: stable\n---\n\n# Existing\n\nOriginal\n';
const draft = (body: string) => `---\ntype: Question\ntitle: Draft\nstatus: draft\n---\n\n# Draft\n\n${body}\n`;

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } });
}

/** 建一個「wiki 是 repo 子目錄」的暫存 repo，對應 knowledge/growth-wiki-hitl 這種配置。 */
function fixtureRepo() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'hatwiki-local-git-test-')));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Fixture');
  git(root, 'config', 'user.email', 'fixture@example.invalid');
  git(root, 'config', 'commit.gpgsign', 'false');
  const wikiDir = path.join(root, 'knowledge', 'wiki');
  mkdirSync(path.join(wikiDir, 'questions'), { recursive: true });
  writeFileSync(path.join(wikiDir, 'questions', 'existing.md'), existing);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'seed');
  return { root, wikiDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test('F11: the local dev branch matches the contributor branch format for LOCAL_DEV_ACTOR', () => {
  assert.equal(LOCAL_DEV_ACTOR.userId, 1);
  assert.equal(LOCAL_DEV_BRANCH, 'contrib/u-1/wiki');
  assert.equal(LOCAL_DEV_BRANCH, contributorWikiBranchFor(LOCAL_DEV_ACTOR.userId));
  assert.equal(isContributorBranch(LOCAL_DEV_BRANCH), true);
  assert.equal(LOCAL_DEV_PUBLIC_REF, 'main');
});

test('F11: reads main, writes only contrib/u-1/wiki, and never touches main or the working tree', async () => {
  const fixture = fixtureRepo();
  try {
    const repo = await createLocalGitRepository({ wikiDir: fixture.wikiDir });
    const mainBefore = await repo.resolveRef('main');
    assert.match(mainBefore ?? '', /^[a-f\d]{40}$/);
    assert.equal(await repo.resolveRef(LOCAL_DEV_BRANCH), null);
    await assert.rejects(repo.resolveRef('feature/x'), /ref_forbidden/);

    const page = await repo.readPage('questions/existing', 'main');
    assert.equal(page?.content, existing);
    assert.equal(page?.sha, git(fixture.root, 'hash-object', 'knowledge/wiki/questions/existing.md').trim());

    // 寫 main 或不帶 ref 一律拒絕。
    for (const ref of [undefined, 'main', 'contrib/u-2/notes']) {
      await assert.rejects(repo.commitPage({ pageId: 'questions/existing', baseSha: page!.sha, content: draft('x'), message: 'm', ref }), /write_ref_forbidden/);
    }

    assert.deepEqual(await repo.ensureBranch({ branch: LOCAL_DEV_BRANCH, baseRef: 'main' }), { branch: LOCAL_DEV_BRANCH, sha: mainBefore, created: true });
    assert.equal((await repo.ensureBranch({ branch: LOCAL_DEV_BRANCH, baseRef: 'main' })).created, false);

    const edited = existing.replace('Original', 'Edited on branch');
    const { revision } = await repo.commitPage({ pageId: 'questions/existing', baseSha: page!.sha, content: edited, message: 'Edit\n\nHatWiki-User-ID: 1\nHatWiki-Request-ID: req-1', ref: LOCAL_DEV_BRANCH });
    assert.equal(await repo.resolveRef(LOCAL_DEV_BRANCH), revision);
    assert.equal((await repo.readPage('questions/existing', LOCAL_DEV_BRANCH))?.content, edited);
    assert.equal((await repo.readPage('questions/existing', revision))?.content, edited);

    // main、工作樹、index 都沒變。
    assert.equal(await repo.resolveRef('main'), mainBefore);
    assert.equal((await repo.readPage('questions/existing', 'main'))?.content, existing);
    assert.equal(readFileSync(path.join(fixture.wikiDir, 'questions', 'existing.md'), 'utf8'), existing);
    assert.equal(git(fixture.root, 'status', '--porcelain'), '');
    assert.equal(git(fixture.root, 'symbolic-ref', 'HEAD').trim(), 'refs/heads/main');

    // 過時的 baseSha → StalePageError；新建頁撞到既有檔案也是。
    await assert.rejects(repo.commitPage({ pageId: 'questions/existing', baseSha: page!.sha, content: draft('late'), message: 'm', ref: LOCAL_DEV_BRANCH }), StalePageError);
    await assert.rejects(repo.commitPage({ pageId: 'questions/existing', content: draft('dup'), message: 'm', ref: LOCAL_DEV_BRANCH }), StalePageError);

    assert.deepEqual(await repo.findRequestRevision('questions/existing', 'req-1', { actorUserId: 1 }, LOCAL_DEV_BRANCH), { kind: 'page', revision });
    assert.equal(await repo.findRequestRevision('questions/existing', 'req-1', { actorUserId: 2 }, LOCAL_DEV_BRANCH), null);
    await assert.rejects(repo.saveCandidate({ pageId: 'questions/existing', requestId: 'r', content: 'c', message: 'm', ref: LOCAL_DEV_BRANCH }), /candidates_disabled/);
  } finally {
    fixture.cleanup();
  }
});

test('F11: refuses to move a contributor branch that is checked out in a worktree', async () => {
  const fixture = fixtureRepo();
  try {
    const repo = await createLocalGitRepository({ wikiDir: fixture.wikiDir });
    await repo.ensureBranch({ branch: LOCAL_DEV_BRANCH });
    git(fixture.root, 'switch', '-q', LOCAL_DEV_BRANCH);
    const page = await repo.readPage('questions/existing', LOCAL_DEV_BRANCH);
    await assert.rejects(repo.commitPage({ pageId: 'questions/existing', baseSha: page!.sha, content: draft('x'), message: 'm', ref: LOCAL_DEV_BRANCH }), /local_branch_checked_out/);
  } finally {
    fixture.cleanup();
  }
});

test('F11 end to end: the shared edit service, branch read and diff run against local git', async () => {
  const fixture = fixtureRepo();
  try {
    const repository = await createLocalGitRepository({ wikiDir: fixture.wikiDir });
    const service = createEditPageService({
      repository,
      receipts: createMemoryReceiptStore(),
      policy: { protectedPaths: [], largeEditThreshold: 50_000 },
      branchMode: 'contributor',
    });
    const context = { repository, publicRef: 'main', contributorRef: LOCAL_DEV_BRANCH };

    // 分支尚未建立：讀「我的分支」退回 main。
    const before = await readBranchPage(context, 'questions/existing', 'mine');
    assert.equal(before.ref, 'main');
    assert.equal(before.contributorBranchExists, false);

    await assert.rejects(service.edit(LOCAL_DEV_ACTOR, {
      requestId: 'direct-main', pageId: 'questions/existing', baseSha: before.baseSha, content: draft('x'), reason: 'Try main', ref: 'main',
    }), /main_write_forbidden/);

    await repository.ensureBranch({ branch: LOCAL_DEV_BRANCH, baseRef: 'main' });
    const created = await service.edit(LOCAL_DEV_ACTOR, {
      requestId: 'create-1', pageId: 'questions/new-local-draft', baseSha: NEW_PAGE_BASE_SHA, content: draft('Fresh'), reason: 'New draft', ref: LOCAL_DEV_BRANCH,
    });
    assert.equal(created.status, 'pending_live');

    const readBack = await readBranchPage(context, 'questions/new-local-draft', 'mine');
    assert.equal(readBack.ref, LOCAL_DEV_BRANCH);
    assert.equal(readBack.commitSha, created.revision);
    assert.equal(readBack.status, 'draft');
    await assert.rejects(readBranchPage(context, 'questions/new-local-draft', 'main'), /page_not_found/);

    const stale = await service.edit(LOCAL_DEV_ACTOR, {
      requestId: 'stale-1', pageId: 'questions/existing', baseSha: 'not-the-current-blob', content: draft('Late'), reason: 'Stale', ref: LOCAL_DEV_BRANCH,
    });
    assert.deepEqual(stale, { requestId: 'stale-1', status: 'conflict', currentBaseSha: before.baseSha });
    assert.equal(git(fixture.root, 'ls-tree', '-r', '--name-only', LOCAL_DEV_BRANCH).includes('candidates/'), false);

    const diff = await readBranchDiff(context, 'questions/new-local-draft');
    assert.equal(diff.aheadBy, 1);
    assert.equal(diff.behindBy, 0);
    assert.deepEqual(diff.files, [{ path: 'questions/new-local-draft.md', status: 'added', additions: 9, deletions: 0, pageId: 'questions/new-local-draft' }]);
    assert.equal(diff.page?.base.exists, false);
    assert.equal(diff.page?.head.status, 'draft');
    assert.equal(diff.pullRequestUrl, undefined);
    assert.equal(git(fixture.root, 'status', '--porcelain'), '');
  } finally {
    fixture.cleanup();
  }
});
