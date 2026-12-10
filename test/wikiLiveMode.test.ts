import assert from 'node:assert/strict';
import test from 'node:test';

import { createEditPageService } from '../src/lib/editPageService.ts';
import { getWikiBranchMode, getWikiRepositoryConfig } from '../src/lib/wikiRepositoryConfig.ts';

// wiki-live／R2 覆蓋層已退場（v2.1 §1.2 不變量 5）：只剩 off 與 contributor 兩種模式。
const baseEnv = {
  WIKI_REPO: 'daubas/webmcp-okf',
  WIKI_REF: 'main',
  WIKI_ROOT: '.',
  GITHUB_INSTALLATION_ID: '123',
  GITHUB_REPOSITORY_ID: '1356699469',
};

test('the retired live mode and unknown branch modes fail closed', () => {
  assert.equal(getWikiBranchMode({}), 'off');
  assert.equal(getWikiBranchMode({ WIKI_BRANCH_MODE: 'off' }), 'off');
  assert.equal(getWikiBranchMode({ WIKI_BRANCH_MODE: 'contributor' }), 'contributor');
  for (const mode of ['live', 'LIVE', 'preview', 'contributor ']) {
    assert.throws(() => getWikiBranchMode({ WIKI_BRANCH_MODE: mode }), /Wiki repository is not configured/);
    assert.throws(
      () => getWikiRepositoryConfig({ ...baseEnv, WIKI_BRANCH_MODE: mode, WIKI_PUBLIC_REF: 'wiki-live', WIKI_WRITE_BRANCH: 'wiki-live' }),
      /Wiki repository is not configured/,
    );
  }
});

test('no mode may read from or write to wiki-live', () => {
  for (const mode of ['off', 'contributor']) {
    assert.throws(
      () => getWikiRepositoryConfig({ ...baseEnv, WIKI_BRANCH_MODE: mode, WIKI_WRITE_BRANCH: 'wiki-live' }),
      /Wiki repository is not configured/,
    );
    assert.throws(
      () => getWikiRepositoryConfig({ ...baseEnv, WIKI_BRANCH_MODE: mode, WIKI_PUBLIC_REF: 'wiki-live' }),
      /Wiki repository is not configured/,
    );
  }
});

test('the edit service rejects a wiki-live ref before touching Git or receipts', async () => {
  const calls: string[] = [];
  const service = createEditPageService({
    repository: {
      readPage: async () => { calls.push('read'); return null; },
      findRequestRevision: async () => { calls.push('find'); return null; },
      commitPage: async () => { calls.push('commit'); return { revision: 'unexpected' }; },
      saveCandidate: async () => { calls.push('candidate'); return { revision: 'unexpected' }; },
    },
    receipts: {
      get: async () => { calls.push('receipt.get'); return null; },
      claim: async () => ({ status: 'claimed' as const, token: 'lease' }),
      put: async () => { calls.push('receipt.put'); },
    },
    policy: { protectedPaths: [], largeEditThreshold: 1000 },
  });

  await assert.rejects(service.edit({ userId: 42, login: 'octo' }, {
    requestId: 'request-live',
    pageId: 'guides/overview',
    baseSha: 'live-before',
    content: 'Updated note',
    reason: 'Clarify the note',
    ref: 'wiki-live',
  }), /invalid_input/);
  assert.deepEqual(calls, []);
});
