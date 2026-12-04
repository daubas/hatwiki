import { inspectWikiChanges } from './inspectChanges.ts';

type BrowserTool = {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean; untrustedContentHint?: boolean };
  execute(input: Record<string, unknown>): Promise<unknown>;
};

type ModelContext = {
  registerTool(tool: BrowserTool, options?: { signal?: AbortSignal }): Promise<unknown>;
};

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const encodedPageId = (pageId: unknown) => String(pageId ?? '').split('/').map(encodeURIComponent).join('/');

async function json(response: Response) {
  const body = await response.json() as { error?: string };
  if (!response.ok) throw new Error(body.error || `HatWiki request failed: ${response.status}`);
  return body;
}

export async function registerBrowserReadTools(
  modelContext: ModelContext | undefined,
  fetcher: FetchLike,
  session: 'anonymous' | 'authenticated' = 'anonymous',
) {
  const controller = new AbortController();
  if (!modelContext?.registerTool) return { supported: false, dispose: () => controller.abort() };

  const annotations = { readOnlyHint: true, untrustedContentHint: true } as const;
  const tools: BrowserTool[] = [
    {
      name: 'search_wiki',
      description: 'Search the public HatWiki projection.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Text to find in public Wiki pages.' } },
        required: ['query'],
        additionalProperties: false,
      },
      annotations,
      execute: async ({ query }) => json(await fetcher(`/api/search?${new URLSearchParams({ q: String(query ?? '') })}`)),
    },
    {
      name: 'read_page',
      description: 'Read one public HatWiki page by canonical page ID.',
      inputSchema: {
        type: 'object',
        properties: {
          pageId: { type: 'string', description: 'Bundle-relative page path without .md.' },
        },
        required: ['pageId'],
        additionalProperties: false,
      },
      annotations,
      execute: async ({ pageId }) => {
        const page = await json(await fetcher(`/api/pages/${encodedPageId(pageId)}`));
        if (session === 'anonymous') return page;
        const editable = await json(await fetcher(`/api/edit-source/${encodedPageId(pageId)}`));
        return { ...page, sourceMarkdown: editable.content, baseSha: editable.baseSha };
      },
    },
  ];
  if (session === 'authenticated') tools.push({
      name: 'edit_page',
      description: 'Edit one HatWiki page as the signed-in GitHub user. Requires explicit authorization to publish the submitted material.',
      inputSchema: {
        type: 'object',
        properties: {
          requestId: { type: 'string' },
          pageId: { type: 'string' },
          baseSha: { type: 'string' },
          content: { type: 'string' },
          reason: { type: 'string' },
          authorizationConfirmed: { type: 'boolean', description: 'True only after the user confirms they may publish this material.' },
        },
        required: ['requestId', 'pageId', 'baseSha', 'content', 'reason', 'authorizationConfirmed'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false },
      execute: async (input) => json(await fetcher('/api/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })),
    }, {
      name: 'inspect_changes',
      description: 'Summarize the affected page, citations, WikiLinks, and unresolved markers before an edit is submitted.',
      inputSchema: {
        type: 'object',
        properties: { pageId: { type: 'string' }, content: { type: 'string' } },
        required: ['pageId', 'content'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      execute: async ({ pageId, content }) => inspectWikiChanges(String(pageId ?? ''), String(content ?? '')),
    });

  await Promise.all(tools.map((tool) => modelContext.registerTool(tool, { signal: controller.signal })));
  return { supported: true, dispose: () => controller.abort() };
}
