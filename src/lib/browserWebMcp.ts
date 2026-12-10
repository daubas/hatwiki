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

export type BrowserToolRegistration = {
  supported: boolean;
  /** 實際註冊成功的工具數與名稱（F13）。 */
  toolCount: number;
  toolNames: string[];
  reason?: 'model_context_unavailable' | 'registration_failed';
  dispose: () => void;
};

export type BrowserToolOptions = {
  /** 全站草稿開關的目前值；省略代表預設只查 `stable`。 */
  includeDrafts?: () => boolean;
};

const EDIT_FIELDS = ['requestId', 'pageId', 'baseSha', 'content', 'reason', 'authorizationConfirmed'] as const;
const ERROR_DETAILS = ['currentBaseSha', 'retryAfter', 'reason', 'allowedDirectories', 'revision'];

const encodedPageId = (pageId: unknown) => String(pageId ?? '').split('/').map(encodeURIComponent).join('/');

async function json(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json() as Record<string, unknown>;
  if (!response.ok) {
    const details = Object.fromEntries(ERROR_DETAILS.filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
    const code = String(body.error || `HatWiki request failed: ${response.status}`);
    throw new Error(Object.keys(details).length ? `${code} ${JSON.stringify(details)}` : code);
  }
  return body;
}

/** 登入後的讀取只走分支 API：正文、ref、commitSha、baseSha 都來自同一個固定 commit（F4）。 */
async function readBranchVersion(fetcher: FetchLike, pageId: unknown): Promise<unknown> {
  const url = `/api/branch/page/${encodedPageId(pageId)}`;
  const response = await fetcher(`${url}?ref=mine`);
  if (response.status !== 404) return json(response);
  const missing = await response.json() as { error?: string; ref?: string };
  if (missing.error !== 'page_not_found' || !missing.ref?.startsWith('contrib/')) {
    throw new Error(missing.error || 'page_not_found');
  }
  // 個人分支落後 main 時仍可閱讀，但不給 baseSha，避免拿 main 的版本去寫分支。
  const { baseSha: _baseSha, ...page } = await json(await fetcher(`${url}?ref=main`));
  return { ...page, editable: false, note: 'branch_behind_main: sync main into your contributor branch on GitHub before editing this page' };
}

export async function registerBrowserReadTools(
  modelContext: ModelContext | undefined,
  fetcher: FetchLike,
  session: 'anonymous' | 'authenticated' = 'anonymous',
  options: BrowserToolOptions = {},
): Promise<BrowserToolRegistration> {
  const controller = new AbortController();
  const dispose = () => controller.abort();
  if (!modelContext?.registerTool) {
    return { supported: false, toolCount: 0, toolNames: [], reason: 'model_context_unavailable', dispose };
  }

  const annotations = { readOnlyHint: true, untrustedContentHint: true } as const;
  const tools: BrowserTool[] = [
    {
      name: 'search_wiki',
      description: 'Search the public HatWiki projection. Only status: stable pages are returned unless includeDrafts is true (or the user switched the site to include drafts). Drafts are unreviewed.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to find in public Wiki pages.' },
          includeDrafts: { type: 'boolean', description: 'Defaults to the site-wide drafts switch, which is off.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      annotations,
      execute: async ({ query, includeDrafts }) => {
        const drafts = typeof includeDrafts === 'boolean' ? includeDrafts : options.includeDrafts?.() === true;
        return json(await fetcher(`/api/search?${new URLSearchParams({ q: String(query ?? ''), includeDrafts: drafts ? '1' : '0' })}`));
      },
    },
    {
      name: 'read_page',
      description: session === 'authenticated'
        ? 'Read one HatWiki page from your contributor branch (main if the branch does not exist yet), including unmerged drafts. Returns markdown, full content, ref, commitSha and baseSha.'
        : 'Read one public HatWiki page by canonical page ID. status: draft means unreviewed.',
      inputSchema: {
        type: 'object',
        properties: {
          pageId: { type: 'string', description: 'Bundle-relative page path without .md.' },
        },
        required: ['pageId'],
        additionalProperties: false,
      },
      annotations,
      execute: async ({ pageId }) => session === 'authenticated'
        ? readBranchVersion(fetcher, pageId)
        : json(await fetcher(`/api/pages/${encodedPageId(pageId)}`)),
    },
  ];
  if (session === 'authenticated') tools.push({
    name: 'edit_page',
    description: 'Write one page to your own HatWiki contributor branch as the signed-in GitHub user; main is changed only through a GitHub pull request. Use baseSha from read_page, or baseSha "new" to create a status: draft page under questions/, cases/, platforms/ or strategies/. The branch is public: never include private material. Requires explicit authorization to publish.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string' },
        pageId: { type: 'string' },
        baseSha: { type: 'string', description: 'baseSha from read_page, or "new" to create a draft page.' },
        content: { type: 'string', description: 'Full Markdown file including type and title frontmatter.' },
        reason: { type: 'string' },
        authorizationConfirmed: { type: 'boolean', description: 'True only after the user confirms they may publish this material.' },
      },
      required: [...EDIT_FIELDS],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
    // 只轉送白名單欄位：`ref` 由伺服器決定，私人來源通道（sourceTaskId）已停用（F2）。
    execute: async (input) => json(await fetcher('/api/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(EDIT_FIELDS.map((field) => [field, input[field]]))),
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

  const results = await Promise.allSettled(tools.map(async (tool) => {
    await modelContext.registerTool(tool, { signal: controller.signal });
    return tool.name;
  }));
  const toolNames = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  return {
    supported: true,
    toolCount: toolNames.length,
    toolNames,
    ...(toolNames.length < tools.length ? { reason: 'registration_failed' as const } : {}),
    dispose,
  };
}
