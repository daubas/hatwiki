import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { handleBranchDiffRequest, handleBranchPageRequest } from '../src/lib/branchApi.ts';
import { createMemoryReceiptStore } from '../src/lib/d1ReceiptStore.ts';
import type { EditActor, EditPageInput } from '../src/lib/editContracts.ts';
import { handleEditRequest } from '../src/lib/editHttp.ts';
import { createEditPageService } from '../src/lib/editPageService.ts';
import { LOCAL_DEV_ACTOR } from '../src/lib/localDevMode.ts';
import { createWikiServerContext } from '../src/lib/serverRepository.ts';

const editUrl = 'https://wiki.example/api/edit';
const main = 'a'.repeat(40);
const revision = 'b'.repeat(40);
const content = '---\ntype: Question\ntitle: Example\nstatus: draft\n---\n\nBody\n';

test('contributor HTTP writes verify GitHub access and validate drafts before creating a branch', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = {
    WIKI_REPO: 'acme/wiki',
    WIKI_PUBLIC_REF: 'release',
    WIKI_BRANCH_MODE: 'contributor',
    WIKI_ROOT: '.',
    GITHUB_APP_ID: '10',
    GITHUB_CLIENT_ID: 'client',
    GITHUB_CLIENT_SECRET: 'secret',
    GITHUB_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    GITHUB_INSTALLATION_ID: '20',
    GITHUB_REPOSITORY_ID: '30',
    HATWIKI_STATE: {},
  };
  const calls: string[] = [];
  const refs = new Map([['release', main]]);
  const roles = new Map([[1, 'none'], [2, 'read'], [3, 'triage'], [4, 'none'], [5, 'write'], [6, 'admin'], [7, 'maintain']]);
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/app/installations/20/access_tokens') {
      return Response.json({ token: 'installation-token', expires_at: '2099-01-01T00:00:00Z' });
    }
    const path = decodeURIComponent(url.pathname.replace('/repos/acme/wiki', ''));
    calls.push(`${init.method} ${path}`);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer installation-token');
    if (path.startsWith('/collaborators/')) {
      const id = Number(path.split('/')[2].slice(5));
      return id === 1
        ? new Response(null, { status: 404 })
        : Response.json({ permission: roles.get(id), user: { id } });
    }
    if (path.startsWith('/git/ref/heads/')) {
      const sha = refs.get(path.slice('/git/ref/heads/'.length));
      return sha ? Response.json({ object: { sha } }) : new Response(null, { status: 404 });
    }
    if (path === '/git/refs' && init.method === 'POST') {
      const { ref, sha } = JSON.parse(init.body as string);
      assert.equal(sha, main);
      refs.set(ref.slice('refs/heads/'.length), sha);
      return Response.json({ object: { sha } }, { status: 201 });
    }
    if (path === '/commits') return Response.json([]);
    if (path === '/contents/questions/example.md') {
      if (init.method === 'PUT') {
        const body = JSON.parse(init.body as string);
        assert.ok(refs.has(body.branch));
        assert.equal(atob(body.content), content);
        return Response.json({ commit: { sha: revision } }, { status: 201 });
      }
      if ([main, revision].includes(url.searchParams.get('ref') ?? '')) {
        return Response.json({ sha: 'blob', content: btoa(content) });
      }
      return new Response(null, { status: 404 });
    }
    assert.fail(`unexpected GitHub request: ${init.method} ${path}`);
  });

  const receipts = createMemoryReceiptStore();
  async function submit(actor: EditActor, overrides: Partial<EditPageInput> = {}) {
    const request = new Request(editUrl, {
      method: 'POST',
      body: JSON.stringify({ authorizationConfirmed: true, requestId: `req-${actor.userId}`, pageId: 'questions/example', baseSha: 'new', reason: 'Add example', content, ...overrides }),
    });
    const context = await createWikiServerContext(env, request, actor, false);
    const writeRef = context.contributorRef!;
    const service = createEditPageService({
      repository: context.repository,
      receipts,
      policy: { protectedPaths: [], largeEditThreshold: 1000 },
      branchMode: context.branchMode,
      prepareContributorBranch: context.prepareContributorBranch,
    });
    return handleEditRequest(request, actor, (identity, input) => service.edit(identity, { ...input, ref: writeRef }), { writeRef });
  }

  const writer = { userId: 5, login: 'actor5' };
  for (const [overrides, status, error] of [
    [{ reason: '' }, 400, 'invalid_input'],
    [{ content: '# no frontmatter' }, 400, 'non_public_page'],
    [{ pageId: 'concepts/example' }, 403, 'new_page_forbidden'],
    [{ content: content.replace('draft', 'stable') }, 403, 'new_page_forbidden'],
  ] as const) {
    const response = await submit(writer, overrides);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, error);
  }
  assert.deepEqual(calls, []);

  for (const userId of [1, 2, 3, 4]) {
    const response = await submit({ userId, login: `actor${userId}` });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'fork_required' });
  }
  assert.deepEqual(calls, [1, 2, 3, 4].map((id) => `GET /collaborators/actor${id}/permission`));

  const outsider = { userId: 1, login: 'actor1' };
  const readContext = () => createWikiServerContext(env, new Request(editUrl), outsider, false);
  const mine = await handleBranchPageRequest(outsider, readContext, 'questions/example', 'https://wiki.example/api/branch/page/questions/example?ref=mine');
  assert.equal(mine.status, 200);
  const page = await mine.json();
  assert.equal(page.ref, 'release');
  assert.equal(page.contributorBranchExists, false);
  const diff = await handleBranchDiffRequest(outsider, readContext, 'https://wiki.example/api/branch/diff?pageId=questions/example');
  assert.equal(diff.status, 200);
  assert.equal((await diff.json()).head.exists, false);
  assert.equal(calls.filter((call) => call.includes('/permission')).length, 4);
  assert.deepEqual([...refs.keys()], ['release']);

  for (const userId of [5, 6, 7]) {
    const afterReads = calls.length;
    const response = await submit({ userId, login: `actor${userId}` });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { requestId: `req-${userId}`, status: 'pending_live', revision });
    assert.equal(calls[afterReads], `GET /collaborators/actor${userId}/permission`);
    assert.ok(refs.has(`contrib/u-${userId}/wiki`));
  }
});

test('local simulation prepares the personal branch through local git without GitHub access', async (t) => {
  const fetcher = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://localhost:4321/__local-wiki-git');
    assert.deepEqual(JSON.parse(init.body as string), { op: 'ensureBranch', args: [{ branch: 'contrib/u-1/wiki', baseRef: 'main' }] });
    return Response.json({ ok: true, result: { branch: 'contrib/u-1/wiki', sha: main, created: true } });
  });
  const context = await createWikiServerContext({ HATWIKI_LOCAL_DEV: '1' }, new Request('http://localhost:4321/api/edit'), LOCAL_DEV_ACTOR, true);
  assert.equal(fetcher.mock.callCount(), 0);
  assert.equal(context.mode, 'local');
  await context.prepareContributorBranch!();
  assert.equal(fetcher.mock.callCount(), 1);
});
