import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';

import { StalePageError } from '../src/lib/editContracts.ts';
import { createGitHubAppAuth, createInstallationTokenCache, INSTALLATION_TOKEN_REFRESH_MARGIN_MS } from '../src/lib/githubAppAuth.ts';
import { createGitHubRepository } from '../src/lib/githubRepository.ts';
import { GitHubRateLimitError, isGitHubRateLimited } from '../src/lib/httpErrors.ts';

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
const NOW = Date.parse('2026-12-04T00:00:00Z');

function authWith(fetcher: (url: string, init: RequestInit) => Promise<Response>, options: { now?: () => number; cache?: ReturnType<typeof createInstallationTokenCache> } = {}) {
  return createGitHubAppAuth({
    appId: 'app-1',
    clientId: 'client-1',
    clientSecret: 'secret',
    privateKeyPem,
    redirectUri: 'https://wiki.example/auth/callback',
    fetcher,
    now: options.now ?? (() => NOW),
    tokenCache: options.cache ?? createInstallationTokenCache(),
  });
}

function tokenResponse(token: string, expiresAt = '2026-12-04T01:00:00Z') {
  return new Response(JSON.stringify({ token, expires_at: expiresAt }), { status: 201 });
}

test('F6: reuses one installation token across requests until it nears expiry', async () => {
  const cache = createInstallationTokenCache();
  let issued = 0;
  let now = NOW;
  const fetcher = async () => tokenResponse(`token-${++issued}`);
  // 每個請求都會建新的 auth 物件；快取必須跨物件共用。
  const first = await authWith(fetcher, { cache, now: () => now }).createInstallationToken(7, 99);
  const second = await authWith(fetcher, { cache, now: () => now }).createInstallationToken(7, 99);
  assert.equal(first.token, 'token-1');
  assert.equal(second.token, 'token-1');
  assert.equal(issued, 1);

  // 不同 repository 是不同 key。
  assert.equal((await authWith(fetcher, { cache, now: () => now }).createInstallationToken(7, 100)).token, 'token-2');

  // 進入過期前 5 分鐘的安全窗口就重新簽發。
  now = Date.parse('2026-12-04T01:00:00Z') - INSTALLATION_TOKEN_REFRESH_MARGIN_MS + 1;
  assert.equal((await authWith(fetcher, { cache, now: () => now }).createInstallationToken(7, 99)).token, 'token-3');
  assert.equal(issued, 3);
});

test('F6: concurrent requests share a single token issuance', async () => {
  const cache = createInstallationTokenCache();
  let issued = 0;
  const auth = authWith(async () => {
    issued += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return tokenResponse('shared');
  }, { cache });
  const tokens = await Promise.all([auth.createInstallationToken(7, 99), auth.createInstallationToken(7, 99), auth.createInstallationToken(7, 99)]);
  assert.deepEqual(tokens.map((token) => token.token), ['shared', 'shared', 'shared']);
  assert.equal(issued, 1);
});

test('F6: failures and nearly expired tokens are not cached', async () => {
  const cache = createInstallationTokenCache();
  let calls = 0;
  const failing = authWith(async () => { calls += 1; return new Response('{}', { status: 500 }); }, { cache });
  await assert.rejects(failing.createInstallationToken(7, 99), /github_auth_failed/);
  await assert.rejects(failing.createInstallationToken(7, 99), /github_auth_failed/);
  assert.equal(calls, 2);

  let issued = 0;
  const shortLived = authWith(async () => tokenResponse(`short-${++issued}`, '2026-12-04T00:01:00Z'), { cache });
  await shortLived.createInstallationToken(7, 99);
  await shortLived.createInstallationToken(7, 99);
  assert.equal(issued, 2);
});

test('F6: token issuance maps GitHub 429 and exhausted 403 to github_rate_limited', async () => {
  await assert.rejects(
    authWith(async () => new Response('{}', { status: 429, headers: { 'retry-after': '17' } })).createInstallationToken(7, 99),
    (error: unknown) => error instanceof GitHubRateLimitError && error.retryAfter === 17 && error.status === 429 && error.code === 'github_rate_limited',
  );
  await assert.rejects(
    authWith(async () => new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / 1000 + 120) } })).createInstallationToken(7, 99),
    (error: unknown) => error instanceof GitHubRateLimitError && error.retryAfter === 120,
  );
  // 一般權限不足的 403 不是限流。
  await assert.rejects(authWith(async () => new Response('{}', { status: 403 })).createInstallationToken(7, 99), /github_auth_failed/);
});

test('rate-limit detection follows GitHub primary and secondary limit signals', () => {
  const headers = (values: Record<string, string>) => new Headers(values);
  assert.equal(isGitHubRateLimited(429, headers({})), true);
  assert.equal(isGitHubRateLimited(403, headers({ 'x-ratelimit-remaining': '0' })), true);
  assert.equal(isGitHubRateLimited(403, headers({ 'retry-after': '60' })), true);
  assert.equal(isGitHubRateLimited(403, headers({ 'x-ratelimit-remaining': '12' })), false);
  assert.equal(isGitHubRateLimited(404, headers({ 'x-ratelimit-remaining': '0' })), false);
});

function repository(fetcher: (url: string, init: RequestInit) => Promise<Response>, contributorWritesOnly = false) {
  return createGitHubRepository({ owner: 'acme', repo: 'wiki', branch: 'main', contentRoot: '', token: 'tok', fetcher, contributorWritesOnly });
}

test('F6: repository reads and writes surface GitHub rate limits as github_rate_limited', async () => {
  const limited = repository(async () => new Response('{}', { status: 429, headers: { 'retry-after': '5' } }));
  await assert.rejects(limited.readPage('questions/a', 'contrib/u-1/wiki'), GitHubRateLimitError);
  await assert.rejects(limited.commitPage({ pageId: 'questions/a', baseSha: 'x', content: 'c', message: 'm', ref: 'contrib/u-1/wiki' }), GitHubRateLimitError);
  await assert.rejects(limited.ensureBranch({ branch: 'contrib/u-1/wiki', baseRef: 'main' }), GitHubRateLimitError);
  await assert.rejects(limited.resolveRef('main'), GitHubRateLimitError);
});

test('F1 second line of defence: contributor repositories refuse any non-contributor write without calling GitHub', async () => {
  let calls = 0;
  const repo = repository(async () => { calls += 1; return new Response('{}', { status: 200 }); }, true);
  for (const ref of [undefined, 'main', 'release']) {
    await assert.rejects(repo.commitPage({ pageId: 'questions/a', baseSha: 'x', content: 'c', message: 'm', ref }), /outside a contributor branch/);
    await assert.rejects(repo.saveCandidate({ pageId: 'questions/a', requestId: 'r', content: 'c', message: 'm', ref }), /outside a contributor branch/);
  }
  assert.equal(calls, 0);
});

test('Q1: creating a page omits the sha and treats an existing file (422) as stale', async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const created = repository(async (_url, init) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ commit: { sha: 'd'.repeat(40) } }), { status: 201 });
  }, true);
  assert.deepEqual(await created.commitPage({ pageId: 'questions/new', content: 'c', message: 'm', ref: 'contrib/u-1/wiki' }), { revision: 'd'.repeat(40) });
  assert.equal('sha' in bodies[0], false);
  assert.equal(bodies[0].branch, 'contrib/u-1/wiki');

  const exists = repository(async () => new Response('{}', { status: 422 }), true);
  await assert.rejects(exists.commitPage({ pageId: 'questions/new', content: 'c', message: 'm', ref: 'contrib/u-1/wiki' }), StalePageError);
  // 帶 sha 的 422 仍是一般錯誤，不是衝突。
  await assert.rejects(exists.commitPage({ pageId: 'questions/new', baseSha: 'x', content: 'c', message: 'm', ref: 'contrib/u-1/wiki' }), /GitHub request failed \(422\)/);
});

test('resolveRef and compare expose fixed commits and content-root relative files', async () => {
  const urls: string[] = [];
  const repo = createGitHubRepository({
    owner: 'acme', repo: 'wiki', branch: 'main', contentRoot: 'wiki', token: 'tok',
    fetcher: async (url) => {
      urls.push(url);
      if (url.includes('/git/ref/heads/')) return new Response(JSON.stringify({ object: { sha: 'e'.repeat(40) } }), { status: 200 });
      return new Response(JSON.stringify({
        ahead_by: 2,
        behind_by: 0,
        merge_base_commit: { sha: 'f'.repeat(40) },
        files: [
          { filename: 'wiki/questions/a.md', status: 'added', additions: 4, deletions: 0 },
          { filename: 'wiki/cases/b.md', status: 'renamed', additions: 1, deletions: 1, previous_filename: 'wiki/cases/old-b.md' },
          { filename: 'README.md', status: 'modified', additions: 1, deletions: 0 },
        ],
      }), { status: 200 });
    },
  });
  assert.equal(await repo.resolveRef('contrib/u-1/wiki'), 'e'.repeat(40));
  assert.deepEqual(await repo.compare('a'.repeat(40), 'b'.repeat(40)), {
    aheadBy: 2,
    behindBy: 0,
    mergeBaseSha: 'f'.repeat(40),
    files: [
      { path: 'questions/a.md', status: 'added', additions: 4, deletions: 0 },
      { path: 'cases/b.md', status: 'renamed', additions: 1, deletions: 1, previousPath: 'cases/old-b.md' },
    ],
  });
  assert.equal(urls[1], `https://api.github.com/repos/acme/wiki/compare/${'a'.repeat(40)}...${'b'.repeat(40)}?per_page=100`);
  await assert.rejects(repo.compare('main', 'b'.repeat(40)), /Invalid commit reference/);
});
