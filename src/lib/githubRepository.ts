import { StalePageError, type BranchComparison, type BranchComparisonFile, type EditActor, type RepositoryPage } from './editContracts.ts';
import { ApiError, throwIfGitHubRateLimited } from './httpErrors.ts';
import { isContributorBranch, isSafeBranch } from './wikiRepositoryConfig.ts';

type GitHubResponse = {
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
};

type GitHubFetcher = (url: string, init: RequestInit) => Promise<GitHubResponse>;

export type GitHubRepositoryOptions = {
  owner: string;
  repo: string;
  branch: string;
  contentRoot?: string;
  token: string;
  fetcher: GitHubFetcher;
  /** contributor 模式：commitPage／saveCandidate 只准寫 `contrib/u-*` 分支（第二道防線，擋掉任何寫 main 的呼叫）。 */
  contributorWritesOnly?: boolean;
};

const COMPARISON_STATUSES = new Set<BranchComparisonFile['status']>(['added', 'modified', 'removed', 'renamed', 'copied', 'changed', 'unchanged']);
const COLLABORATOR_PERMISSION_TTL_MS = 5 * 60 * 1000;
const COLLABORATOR_IN_FLIGHT_TTL_MS = 30_000;
const collaboratorPermissions = new Map<string, { userId: Promise<number | null>; expiresAt: number }>();

function canonicalSegments(pageId: string): string[] {
  if (typeof pageId !== 'string' || !pageId) throw new Error('Invalid page path');
  const segments = pageId.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('Invalid page path');
  }
  return segments;
}

function encodeSegments(segments: string[]): string {
  return segments.map((segment) => encodeURIComponent(segment)).join('/');
}

function wikiFileSegments(pageId: string): string[] {
  const segments = canonicalSegments(pageId);
  const last = segments.pop() as string;
  return [...segments, `${last}.md`];
}

function wikiPath(pageId: string, contentRoot: string): string {
  return `contents/${contentRoot ? `${encodeSegments(contentRoot.split('/'))}/` : ''}${encodeSegments(wikiFileSegments(pageId))}`;
}

function wikiRelativePath(pageId: string, contentRoot: string): string {
  return `${contentRoot ? `${contentRoot}/` : ''}${wikiFileSegments(pageId).join('/')}`;
}

function candidateSegments(pageId: string, requestId: string): string[] {
  if (typeof requestId !== 'string' || !requestId || requestId === '.' || requestId === '..') {
    throw new Error('Invalid candidate path');
  }
  return [...canonicalSegments(pageId), `${requestId}.md`];
}

function candidatePath(pageId: string, requestId: string): string {
  return `contents/candidates/${encodeSegments(candidateSegments(pageId, requestId))}`;
}

function candidateRelativePath(pageId: string, requestId: string): string {
  return `candidates/${candidateSegments(pageId, requestId).join('/')}`;
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function isCommitSha(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{40,64}$/i.test(value);
}

function refSha(payload: unknown): string {
  const sha = payload && typeof payload === 'object'
    && (payload as { object?: { sha?: unknown } }).object
    && typeof (payload as { object: { sha?: unknown } }).object.sha === 'string'
    ? (payload as { object: { sha: string } }).object.sha
    : undefined;
  if (!isCommitSha(sha)) throw new Error('GitHub response was invalid');
  return sha;
}

/** 把相對於 repo 根目錄的路徑轉成相對於 wiki 內容根目錄；不在內容根目錄底下回傳 null。 */
export function contentRelativePath(path: string, contentRoot: string): string | null {
  if (!contentRoot) return path;
  return path.startsWith(`${contentRoot}/`) ? path.slice(contentRoot.length + 1) : null;
}

async function send(fetcher: GitHubFetcher, url: string, init: RequestInit): Promise<GitHubResponse> {
  let response: GitHubResponse;
  try {
    response = await fetcher(url, init);
  } catch {
    throw new Error('GitHub request failed');
  }
  throwIfGitHubRateLimited(response.status, response.headers);
  return response;
}

async function readJson(response: GitHubResponse): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error('GitHub response was invalid');
  }
}

async function putContent(
  fetcher: GitHubFetcher,
  url: string,
  headers: Record<string, string>,
  body: Record<string, string>,
  staleOnConflict = false,
): Promise<{ revision: string }> {
  const response = await send(fetcher, url, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // 409：baseSha 過時。422 且沒帶 sha：檔案已存在（新建頁撞名）。兩者都算衝突。
  if (staleOnConflict && (response.status === 409 || (response.status === 422 && body.sha === undefined))) throw new StalePageError();
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`GitHub request failed (${response.status})`);
  }

  const payload = await readJson(response);
  const revision =
    payload && typeof payload === 'object' &&
    (payload as { commit?: { sha?: unknown } }).commit &&
    typeof (payload as { commit: { sha?: unknown } }).commit.sha === 'string'
      ? (payload as { commit: { sha: string } }).commit.sha
      : undefined;
  if (!revision) throw new Error('GitHub response was invalid');
  return { revision };
}

export function createGitHubRepository(options: GitHubRepositoryOptions) {
  const fetcher = options.fetcher;
  const apiBase = `https://api.github.com/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${options.token}`,
    'User-Agent': 'HatWiki-WebMCP',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const writableCollaboratorId = async (login: string): Promise<number | null> => {
    const url = `${apiBase}/collaborators/${encodeURIComponent(login)}/permission`;
    const response = await send(fetcher, url, { method: 'GET', headers });
    if (response.status === 404) return null;
    if (response.status !== 200) throw new Error(`GitHub request failed (${response.status})`);
    const result = await readJson(response) as { permission?: string; user?: { id?: unknown } } | null;
    if (result?.permission !== 'admin' && result?.permission !== 'maintain' && result?.permission !== 'write') return null;
    const id = result.user?.id;
    return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
  };

  const writeBranch = (ref: string | undefined): string => {
    const branch = ref ?? options.branch;
    if (!isSafeBranch(branch)) throw new Error('Invalid branch reference');
    if (options.contributorWritesOnly && !isContributorBranch(branch)) throw new Error('Refusing to write outside a contributor branch');
    return branch;
  };

  const readRef = async (ref: string): Promise<string | null> => {
    const response = await send(fetcher, `${apiBase}/git/ref/heads/${encodeURIComponent(ref)}`, { method: 'GET', headers });
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) throw new Error(`GitHub request failed (${response.status})`);
    return refSha(await readJson(response));
  };

  const createRef = async (branch: string, sha: string): Promise<string | null> => {
    const response = await send(fetcher, `${apiBase}/git/refs`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
    });
    if (response.status === 409 || response.status === 422) return null;
    if (response.status < 200 || response.status >= 300) throw new Error(`GitHub request failed (${response.status})`);
    return refSha(await readJson(response));
  };

  const findCommitRevision = async (
    relativePath: string,
    requestId: string,
    identity?: { actorUserId: number },
    ref?: string,
  ): Promise<string | null> => {
    const branch = ref ?? options.branch;
    if (!isSafeBranch(branch)) throw new Error('Invalid branch reference');
    const url = `${apiBase}/commits?path=${encodeURIComponent(relativePath)}&sha=${encodeURIComponent(branch)}&per_page=100`;
    const response = await send(fetcher, url, { method: 'GET', headers });
    if (response.status === 404) return null;
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`GitHub request failed (${response.status})`);
    }

    const payload = await readJson(response);
    if (!Array.isArray(payload)) throw new Error('GitHub response was invalid');
    const trailers = [`HatWiki-Request-ID: ${requestId}`];
    if (identity) trailers.push(`HatWiki-User-ID: ${identity.actorUserId}`);
    for (const entry of payload) {
      if (
        entry && typeof entry === 'object' &&
        typeof (entry as { sha?: unknown }).sha === 'string' &&
        (entry as { commit?: unknown }).commit &&
        typeof (entry as { commit: { message?: unknown } }).commit.message === 'string' &&
        trailers.every((trailer) => (entry as { commit: { message: string } }).commit.message.split(/\r?\n/).includes(trailer))
      ) {
        return (entry as { sha: string }).sha;
      }
    }
    return null;
  };

  const contentRoot = options.contentRoot ?? 'wiki';
  return {
    async assertCollaboratorWrite(actor: EditActor): Promise<void> {
      const key = `${options.owner}/${options.repo}:${actor.login}`.toLowerCase();
      const now = Date.now();
      let cached = collaboratorPermissions.get(key);
      if (!cached || cached.expiresAt <= now) {
        for (const [cachedKey, entry] of collaboratorPermissions) {
          if (entry.expiresAt <= now) collaboratorPermissions.delete(cachedKey);
        }
        const entry = {
          expiresAt: now + COLLABORATOR_IN_FLIGHT_TTL_MS,
          userId: writableCollaboratorId(actor.login).then(
            (userId) => {
              entry.expiresAt = Date.now() + COLLABORATOR_PERMISSION_TTL_MS;
              return userId;
            },
            (error) => {
              if (collaboratorPermissions.get(key) === entry) collaboratorPermissions.delete(key);
              throw error;
            },
          ),
        };
        collaboratorPermissions.set(key, entry);
        cached = entry;
      }
      if (await cached.userId !== actor.userId) throw new ApiError('fork_required', 403);
    },

    async resolveRef(ref: string): Promise<string | null> {
      if (!isSafeBranch(ref)) throw new Error('Invalid branch reference');
      return readRef(ref);
    },

    async ensureBranch({ branch, baseRef }: { branch: string; baseRef?: string }) {
      if (!isContributorBranch(branch)) throw new Error('Invalid contribution branch');
      if (baseRef !== undefined && !isSafeBranch(baseRef)) throw new Error('Invalid branch reference');

      const existing = await readRef(branch);
      if (existing) return { branch, sha: existing, created: false };

      // 個人分支只從公開版（預設 main）分出；wiki-live 覆蓋層已退場。
      const candidateBaseRef = baseRef ?? 'main';
      const baseSha = await readRef(candidateBaseRef);
      if (!baseSha) throw new Error('GitHub base branch was not found');
      const created = await createRef(branch, baseSha);
      if (created) return { branch, sha: created, created: true, baseRef: candidateBaseRef };
      const raced = await readRef(branch);
      if (raced) return { branch, sha: raced, created: false };
      throw new Error('GitHub branch creation conflict');
    },

    async readPage(pageId: string, ref = options.branch): Promise<RepositoryPage | null> {
      if (!isSafeBranch(ref)) throw new Error('Invalid branch reference');
      const url = `${apiBase}/${wikiPath(pageId, contentRoot)}?ref=${encodeURIComponent(ref)}`;
      const response = await send(fetcher, url, { method: 'GET', headers });
      if (response.status === 404) return null;
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`GitHub request failed (${response.status})`);
      }

      const payload = await readJson(response);
      if (
        !payload ||
        typeof payload !== 'object' ||
        typeof (payload as { sha?: unknown }).sha !== 'string' ||
        typeof (payload as { content?: unknown }).content !== 'string'
      ) {
        throw new Error('GitHub response was invalid');
      }
      const file = payload as { sha: string; content: string };
      return { sha: file.sha, content: decodeBase64Utf8(file.content) };
    },

    async findRequestRevision(pageId: string, requestId: string, identity?: { actorUserId: number }, ref?: string) {
      const pagePath = wikiRelativePath(pageId, contentRoot);
      const candidateFilePath = candidateRelativePath(pageId, requestId);
      const pageRevision = await findCommitRevision(pagePath, requestId, identity, ref);
      if (pageRevision) return { kind: 'page' as const, revision: pageRevision };
      const candidateRevision = await findCommitRevision(candidateFilePath, requestId, identity, ref);
      if (candidateRevision) return { kind: 'candidate' as const, revision: candidateRevision };
      return null;
    },

    async commitPage(input: { pageId: string; baseSha?: string; content: string; message: string; ref?: string }) {
      const branch = writeBranch(input.ref);
      return putContent(fetcher, `${apiBase}/${wikiPath(input.pageId, contentRoot)}`, headers, {
        message: input.message,
        content: encodeBase64Utf8(input.content),
        branch,
        ...(input.baseSha === undefined ? {} : { sha: input.baseSha }),
      }, true);
    },

    async saveCandidate(input: { pageId: string; content: string; requestId: string; message: string; ref?: string }) {
      const branch = writeBranch(input.ref);
      return putContent(fetcher, `${apiBase}/${candidatePath(input.pageId, input.requestId)}`, headers, {
        message: input.message,
        content: encodeBase64Utf8(input.content),
        branch,
      });
    },

    async compare(baseCommit: string, headCommit: string): Promise<BranchComparison> {
      if (!isCommitSha(baseCommit) || !isCommitSha(headCommit)) throw new Error('Invalid commit reference');
      const response = await send(fetcher, `${apiBase}/compare/${baseCommit}...${headCommit}?per_page=100`, { method: 'GET', headers });
      if (response.status < 200 || response.status >= 300) throw new Error(`GitHub request failed (${response.status})`);
      const payload = await readJson(response) as {
        ahead_by?: unknown; behind_by?: unknown; merge_base_commit?: { sha?: unknown };
        files?: Array<{ filename?: unknown; status?: unknown; additions?: unknown; deletions?: unknown; previous_filename?: unknown }>;
      };
      if (!payload || typeof payload !== 'object') throw new Error('GitHub response was invalid');
      const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : 0);
      const files = (Array.isArray(payload.files) ? payload.files : []).flatMap((file): BranchComparisonFile[] => {
        if (!file || typeof file.filename !== 'string') return [];
        const path = contentRelativePath(file.filename, contentRoot);
        if (!path) return [];
        const status = typeof file.status === 'string' && COMPARISON_STATUSES.has(file.status as BranchComparisonFile['status'])
          ? file.status as BranchComparisonFile['status']
          : 'changed';
        const previousPath = typeof file.previous_filename === 'string' ? contentRelativePath(file.previous_filename, contentRoot) : null;
        return [{ path, status, additions: count(file.additions), deletions: count(file.deletions), ...(previousPath ? { previousPath } : {}) }];
      });
      return {
        aheadBy: count(payload.ahead_by),
        behindBy: count(payload.behind_by),
        mergeBaseSha: isCommitSha(payload.merge_base_commit?.sha) ? payload.merge_base_commit.sha as string : null,
        files,
      };
    },
  };
}
