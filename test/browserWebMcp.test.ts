import assert from 'node:assert/strict';
import test from 'node:test';

import { registerBrowserReadTools } from '../src/lib/browserWebMcp.ts';

test('registers browser-native read tools that reuse the public HTTP API', async () => {
  const registered: Array<{ tool: any; signal?: AbortSignal }> = [];
  const requests: string[] = [];
  const modelContext = {
    registerTool: async (tool: any, options?: { signal?: AbortSignal }) => registered.push({ tool, signal: options?.signal }),
  };
  const fetchJson = async (url: string) => {
    requests.push(url);
    return { ok: true, json: async () => ({ url }) } as Response;
  };

  const registration = await registerBrowserReadTools(modelContext, fetchJson);

  assert.equal(registration.supported, true);
  assert.deepEqual(registered.map(({ tool }) => tool.name), ['search_wiki', 'read_page']);
  assert.ok(registered.every(({ signal }) => signal && !signal.aborted));
  for (const { tool } of registered) {
    assert.deepEqual(tool.annotations, {
      readOnlyHint: true,
      untrustedContentHint: true,
    });
  }
  assert.equal(registration.toolCount, 2);
  assert.deepEqual(registration.toolNames, ['search_wiki', 'read_page']);
  assert.deepEqual(await registered[0].tool.execute({ query: 'shared memory' }), { url: '/api/search?q=shared+memory&includeDrafts=0' });
  assert.deepEqual(await registered[1].tool.execute({ pageId: 'concepts/hatwiki' }), { url: '/api/pages/concepts/hatwiki' });
  assert.deepEqual(requests, ['/api/search?q=shared+memory&includeDrafts=0', '/api/pages/concepts/hatwiki']);

  registration.dispose();
  assert.ok(registered.every(({ signal }) => signal?.aborted));
});

test('registers edit_page as an authorization-gated write through the session API', async () => {
  const registered: any[] = [];
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const fetchJson = async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    return { ok: true, json: async () => ({ status: 'committed' }) } as Response;
  };

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');
  const tool = registered.find(({ name }) => name === 'edit_page');
  const input = {
    requestId: 'request-1',
    pageId: 'concepts/hatwiki',
    baseSha: 'blob-1',
    content: '# Updated',
    reason: 'Clarify',
    authorizationConfirmed: true,
  };

  assert.equal(tool.annotations.readOnlyHint, false);
  assert.match(tool.description, /GitHub/);
  assert.deepEqual(await tool.execute(input), { status: 'committed' });
  assert.deepEqual(requests, [{
    url: '/api/edit',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
  }]);
});

test('authenticated read_page returns one consistent version from the branch API only', async () => {
  const registered: any[] = [];
  const requests: string[] = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const version = { pageId: 'questions/new-draft', ref: 'contrib/u-1/wiki', commitSha: 'commit-1', baseSha: 'blob-1', markdown: '# Draft', status: 'draft' };
  const fetchJson = async (url: string) => {
    requests.push(url);
    return { ok: true, status: 200, json: async () => version } as Response;
  };

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');

  assert.deepEqual(await registered.find(({ name }) => name === 'read_page').execute({ pageId: 'questions/new-draft' }), version);
  assert.deepEqual(requests, ['/api/branch/page/questions/new-draft?ref=mine']);
});

test('read_page falls back to main without a writable baseSha when the branch lags behind', async () => {
  const registered: any[] = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const fetchJson = async (url: string) => (url.endsWith('ref=mine')
    ? { ok: false, status: 404, json: async () => ({ error: 'page_not_found', ref: 'contrib/u-1/wiki' }) }
    : { ok: true, status: 200, json: async () => ({ ref: 'main', baseSha: 'blob-main', markdown: '# Main' }) }) as Response;

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');
  const page = await registered.find(({ name }) => name === 'read_page').execute({ pageId: 'questions/new-on-main' });

  assert.equal(page.ref, 'main');
  assert.equal(page.editable, false);
  assert.equal('baseSha' in page, false);
});

test('search_wiki follows the site drafts switch and lets the caller override it', async () => {
  const registered: any[] = [];
  const requests: string[] = [];
  const fetchJson = async (url: string) => {
    requests.push(url);
    return { ok: true, json: async () => [] } as unknown as Response;
  };
  await registerBrowserReadTools({ registerTool: async (tool: any) => registered.push(tool) }, fetchJson, 'anonymous', { includeDrafts: () => true });

  await registered[0].execute({ query: 'x' });
  await registered[0].execute({ query: 'x', includeDrafts: false });

  assert.deepEqual(requests, ['/api/search?q=x&includeDrafts=1', '/api/search?q=x&includeDrafts=0']);
});

test('edit_page can create a draft and never forwards ref or sourceTaskId', async () => {
  const registered: any[] = [];
  let body: Record<string, unknown> = {};
  await registerBrowserReadTools({ registerTool: async (tool: any) => registered.push(tool) }, async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return { ok: true, json: async () => ({ status: 'pending_live' }) } as Response;
  }, 'authenticated');
  const input = { requestId: 'r', pageId: 'questions/new', baseSha: 'new', content: 'c', reason: 'why', authorizationConfirmed: true };

  await registered.find(({ name }) => name === 'edit_page').execute({ ...input, ref: 'main', sourceTaskId: 'private' });

  assert.deepEqual(body, input);
});

test('counts only the tools that were actually registered', async () => {
  const registration = await registerBrowserReadTools({
    registerTool: async (tool: any) => { if (tool.name === 'edit_page') throw new Error('refused'); },
  }, fetch, 'authenticated');

  assert.equal(registration.toolCount, 3);
  assert.deepEqual(registration.toolNames, ['search_wiki', 'read_page', 'inspect_changes']);
  assert.equal(registration.reason, 'registration_failed');
});

test('registers only the retained tools for authenticated sessions', async () => {
  const registered: any[] = [];
  const requests: string[] = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const fetchJson = async (url: string) => {
    requests.push(url);
    return { ok: true, json: async () => ({ url }) } as Response;
  };

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');
  assert.deepEqual(registered.map(({ name }) => name), ['search_wiki', 'read_page', 'edit_page', 'inspect_changes']);
  assert.equal('sourceTaskId' in registered[2].inputSchema.properties, false);
  assert.deepEqual(await registered[3].execute({ pageId: 'concepts/hatwiki', content: '[[concepts/shared]]' }), {
    affectedPages: ['concepts/hatwiki'], citations: [], wikiLinks: ['concepts/shared'], unresolved: [],
  });
  assert.deepEqual(requests, []);
});

test('does nothing in browsers without WebMCP', async () => {
  const registration = await registerBrowserReadTools(undefined, fetch);
  assert.equal(registration.supported, false);
  assert.equal(registration.toolCount, 0);
  assert.deepEqual(registration.toolNames, []);
  assert.equal(registration.reason, 'model_context_unavailable');
  registration.dispose();
});

test('write tools preserve actionable API error codes', async () => {
  const registered: any[] = [];
  await registerBrowserReadTools({ registerTool: async (tool: any) => { registered.push(tool); } }, async () => ({
    ok: false, status: 409, json: async () => ({ error: 'request_conflict' }),
  } as Response), 'authenticated');
  await assert.rejects(
    registered.find(({ name }) => name === 'edit_page').execute({ requestId: 'request-1', pageId: 'concepts/hatwiki', baseSha: 'blob-1', content: '# Draft', reason: 'Clarify', authorizationConfirmed: true }),
    /request_conflict/,
  );
});
