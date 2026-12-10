import assert from 'node:assert/strict';
import test from 'node:test';

import { getWikiPublicRef, getWikiRepositoryConfig, isContributorBranchMode, isSafeBranch } from '../src/lib/wikiRepositoryConfig.ts';

test('uses one external content repository for authenticated reads and writes', () => {
  assert.deepEqual(getWikiRepositoryConfig({
    WIKI_REPO: 'daubas/webmcp-okf',
    WIKI_REF: 'main',
    WIKI_ROOT: '.',
    GITHUB_INSTALLATION_ID: '123',
    GITHUB_REPOSITORY_ID: '1356699469',
  }), {
    owner: 'daubas',
    repo: 'webmcp-okf',
    branch: 'main',
    publicRef: 'main',
    branchMode: 'off',
    contentRoot: '',
    installationId: 123,
    repositoryId: 1356699469,
  });
});

test('enables contributor branch mode only for the exact opt-in flag', () => {
  assert.equal(isContributorBranchMode({}), false);
  assert.equal(isContributorBranchMode({ WIKI_BRANCH_MODE: 'off' }), false);
  assert.equal(isContributorBranchMode({ WIKI_BRANCH_MODE: 'contributor' }), true);
  assert.equal(isContributorBranchMode({ WIKI_BRANCH_MODE: 'CONTRIBUTOR' }), false);
  assert.equal(isContributorBranchMode({ WIKI_BRANCH_MODE: 'unexpected' }), false);
});

test('contributor mode has no default write branch and reads the public ref', () => {
  const env = {
    WIKI_REPO: 'daubas/growth-wiki-hitl',
    WIKI_REF: 'main',
    WIKI_PUBLIC_REF: 'main',
    WIKI_BRANCH_MODE: 'contributor',
    WIKI_ROOT: '.',
    GITHUB_INSTALLATION_ID: '123',
    GITHUB_REPOSITORY_ID: '1356699469',
  };
  assert.deepEqual(getWikiRepositoryConfig(env), {
    owner: 'daubas',
    repo: 'growth-wiki-hitl',
    branch: 'main',
    publicRef: 'main',
    branchMode: 'contributor',
    contentRoot: '',
    installationId: 123,
    repositoryId: 1356699469,
  });
  assert.equal(getWikiPublicRef({ WIKI_REF: 'main', WIKI_PUBLIC_REF: 'release' }), 'release');
  // F1：contributor 模式下殘留 WIKI_WRITE_BRANCH（不論 main 或 contrib/*）都視為設定錯誤，fail closed。
  for (const writeBranch of ['main', 'contrib/u-42/wiki', 'contrib/octo/geo']) {
    assert.throws(() => getWikiRepositoryConfig({ ...env, WIKI_WRITE_BRANCH: writeBranch }), /Wiki repository is not configured/);
  }
  assert.throws(() => getWikiRepositoryConfig({ ...env, WIKI_PUBLIC_REF: 'contrib/u-42/wiki' }), /Wiki repository is not configured/);
});

test('the growth-wiki-hitl deployment locks contributor mode with main as the public ref', async () => {
  const { readFile } = await import('node:fs/promises');
  const raw = await readFile(new URL('../wrangler.growth-wiki-hitl.jsonc', import.meta.url), 'utf8');
  const vars = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '')).vars;
  assert.equal(vars.WIKI_BRANCH_MODE, 'contributor');
  assert.equal(vars.WIKI_PUBLIC_REF, 'main');
  assert.equal('WIKI_WRITE_BRANCH' in vars, false);
  assert.equal(getWikiRepositoryConfig({ ...vars, GITHUB_INSTALLATION_ID: '1', GITHUB_REPOSITORY_ID: '2' }).branchMode, 'contributor');
});

test('rejects missing or malformed repository configuration', () => {
  const base = {
    WIKI_REPO: 'daubas/webmcp-okf',
    WIKI_REF: 'main',
    WIKI_ROOT: '.',
    GITHUB_INSTALLATION_ID: '123',
    GITHUB_REPOSITORY_ID: '1356699469',
  };

  for (const invalid of [
    { ...base, WIKI_REPO: undefined },
    { ...base, WIKI_REPO: 'webmcp-okf' },
    { ...base, WIKI_REPO: '../target' },
    { ...base, WIKI_REPO: 'owner/repo name' },
    { ...base, WIKI_ROOT: '../private' },
    { ...base, WIKI_PUBLIC_REF: 'wiki live' },
    { ...base, WIKI_WRITE_BRANCH: 'contrib//octo' },
    { ...base, WIKI_BRANCH_MODE: 'off', WIKI_WRITE_BRANCH: 'contrib/u-42/geo' },
    { ...base, GITHUB_REPOSITORY_ID: 'not-a-number' },
  ]) {
    assert.throws(() => getWikiRepositoryConfig(invalid), /Wiki repository is not configured/);
  }
});

test('rejects hidden path segments in Git refs', () => {
  assert.equal(isSafeBranch('contrib/u-42/.hidden'), false);
  assert.equal(isSafeBranch('contrib/u-42/topic.lock'), false);
});
