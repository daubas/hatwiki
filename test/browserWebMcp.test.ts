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
  assert.deepEqual(await registered[0].tool.execute({ query: 'shared memory' }), { url: '/api/search?q=shared+memory' });
  assert.deepEqual(await registered[1].tool.execute({ pageId: 'concepts/hatwiki' }), { url: '/api/pages/concepts/hatwiki' });
  assert.deepEqual(requests, ['/api/search?q=shared+memory', '/api/pages/concepts/hatwiki']);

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

test('authenticated read_page includes the canonical markdown and blob sha needed by edit_page', async () => {
  const registered: any[] = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const fetchJson = async (url: string) => ({
    ok: true,
    json: async () => url.startsWith('/api/edit-source/')
      ? { pageId: 'concepts/example', baseSha: 'blob-1', content: '# Canonical' }
      : { pageId: 'concepts/example', title: 'Example', markdown: '# Public' },
  }) as Response;

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');

  assert.deepEqual(await registered.find(({ name }) => name === 'read_page').execute({ pageId: 'concepts/example' }), {
    pageId: 'concepts/example',
    title: 'Example',
    markdown: '# Public',
    sourceMarkdown: '# Canonical',
    baseSha: 'blob-1',
  });
});

test('read_page can request a public live variant without changing the page route', async () => {
  const registered: any[] = [];
  const requests: string[] = [];
  await registerBrowserReadTools(
    { registerTool: async (tool: any) => registered.push(tool) },
    async (url: string) => {
      requests.push(url);
      return { ok: true, json: async () => ({ pageId: 'concepts/example', variantId: 'alt-1' }) } as Response;
    },
  );

  await registered.find(({ name }) => name === 'read_page').execute({ pageId: 'concepts/example', variantId: 'alt 1' });

  assert.deepEqual(requests, ['/api/pages/concepts/example?variant=alt%201']);
});

test('registers the Gate B source tools only for authenticated sessions', async () => {
  const registered: any[] = [];
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const modelContext = { registerTool: async (tool: any) => registered.push(tool) };
  const fetchJson = async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    return { ok: true, json: async () => ({ url }) } as Response;
  };

  await registerBrowserReadTools(modelContext, fetchJson, 'authenticated');
  assert.deepEqual(registered.map(({ name }) => name), ['search_wiki', 'read_page', 'edit_page', 'add_source', 'get_ingestion_status', 'get_workspace', 'save_draft', 'inspect_changes']);
  assert.equal(registered[2].inputSchema.properties.sourceTaskId.type, 'string');
  const addInput = { requestId: 'source-1', title: 'Note', content: 'Body', targetPageId: 'concepts/hatwiki', authorizationConfirmed: true };
  assert.deepEqual(await registered[3].execute(addInput), { url: '/api/sources' });
  assert.deepEqual(await registered[4].execute({ taskId: 'task-1' }), { url: '/api/ingestions/task-1' });
  assert.deepEqual(await registered[5].execute({ taskId: 'task-1' }), { url: '/api/workspaces/task-1' });
  const draftInput = { taskId: 'task-1', baseSha: 'blob-1', content: '# Draft', feedback: 'Review', expectedVersion: 0 };
  assert.deepEqual(await registered[6].execute(draftInput), { url: '/api/workspaces/task-1' });
  assert.deepEqual(await registered[7].execute({ pageId: 'concepts/hatwiki', content: '[[concepts/shared]]' }), {
    affectedPages: ['concepts/hatwiki'], citations: [], wikiLinks: ['concepts/shared'], unresolved: [],
  });
  assert.equal(registered[3].annotations.readOnlyHint, false);
  assert.equal(registered[4].annotations.untrustedContentHint, true);
  assert.deepEqual(requests.slice(-4), [
    { url: '/api/sources', init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(addInput) } },
    { url: '/api/ingestions/task-1', init: undefined },
    { url: '/api/workspaces/task-1', init: undefined },
    { url: '/api/workspaces/task-1', init: { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseSha: 'blob-1', content: '# Draft', feedback: 'Review', expectedVersion: 0 }) } },
  ]);
});

test('does nothing in browsers without WebMCP', async () => {
  const registration = await registerBrowserReadTools(undefined, fetch);
  assert.equal(registration.supported, false);
  registration.dispose();
});

test('write tools preserve actionable API error codes', async () => {
  const registered: any[] = [];
  await registerBrowserReadTools({ registerTool: async (tool: any) => { registered.push(tool); } }, async () => ({
    ok: false, status: 409, json: async () => ({ error: 'workspace_stale' }),
  } as Response), 'authenticated');
  await assert.rejects(
    registered.find(({ name }) => name === 'save_draft').execute({ taskId: 'task-1', baseSha: 'blob-1', content: '# Draft', feedback: '', expectedVersion: 1 }),
    /workspace_stale/,
  );
});

test('registers A2UI reading tools when a readingSurface bridge is provided', async () => {
  const registered: any[] = [];
  const calls: Array<{ method: string; arg: unknown }> = [];
  const readingSurface = {
    renderRound: async (payload: any) => {
      calls.push({ method: 'renderRound', arg: payload });
      return { status: 'rendered' as const, pageId: payload.pageId, round: payload.round, cardCount: payload.cards.length };
    },
    getResponses: async (pageId?: string) => {
      calls.push({ method: 'getResponses', arg: pageId });
      return { status: 'awaiting_submission' as const, pageId: pageId ?? 'cases/joeman', round: 1, submission: null, formattedSummary: '' };
    },
  };

  await registerBrowserReadTools(
    { registerTool: async (tool: any) => registered.push(tool) },
    async () => ({ ok: true, json: async () => ({}) } as Response),
    'anonymous',
    { readingSurface },
  );

  assert.deepEqual(registered.map(({ name }) => name), ['search_wiki', 'read_page', 'render_reading_ui', 'get_reading_responses']);
  const renderTool = registered.find(({ name }) => name === 'render_reading_ui');
  const getTool = registered.find(({ name }) => name === 'get_reading_responses');
  assert.equal(renderTool.annotations.readOnlyHint, false);
  assert.equal(getTool.annotations.readOnlyHint, true);

  const receipt = await renderTool.execute({
    pageId: 'cases/joeman',
    round: 1,
    cards: [{ id: 'p1', kind: 'passage', title: '重點', body: '內容' }],
  });
  assert.deepEqual(receipt, { status: 'rendered', pageId: 'cases/joeman', round: 1, cardCount: 1 });
  await assert.rejects(renderTool.execute({ pageId: '../bad', round: 1, cards: [] }), /invalid_input/);

  const responses = await getTool.execute({ pageId: 'cases/joeman' });
  assert.equal(responses.status, 'awaiting_submission');
  assert.equal(calls.length, 2);
});
