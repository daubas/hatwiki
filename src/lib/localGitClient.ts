import { StalePageError, type BranchComparison, type BranchRepository, type RepositoryPage } from './editContracts.ts';

/**
 * F11：`HATWIKI_LOCAL_DEV=1` 時，Worker 端透過 dev server 的 `/__local-wiki-git` 中介層操作本機 git，
 * 介面與 GitHub 版 BranchRepository 相同，因此編輯、分支讀取與 Diff 走同一套服務程式碼。
 */
export const LOCAL_WIKI_GIT_PATH = '/__local-wiki-git';

export type LocalGitOperation = 'resolveRef' | 'readPage' | 'findRequestRevision' | 'commitPage' | 'saveCandidate' | 'ensureBranch' | 'compare';

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export function createLocalGitClient(endpoint: string, fetcher: Fetcher = fetch): BranchRepository {
  async function call<T>(op: LocalGitOperation, args: unknown[]): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op, args }),
      });
    } catch {
      throw new Error('local_git_unavailable');
    }
    let payload: { ok?: boolean; result?: T; error?: string };
    try {
      payload = await response.json() as typeof payload;
    } catch {
      throw new Error('local_git_unavailable');
    }
    if (payload.ok) return payload.result as T;
    if (payload.error === 'stale_page') throw new StalePageError();
    throw new Error(payload.error || 'local_git_failed');
  }

  return {
    resolveRef: (ref) => call<string | null>('resolveRef', [ref]),
    readPage: (pageId, ref) => call<RepositoryPage | null>('readPage', [pageId, ref ?? null]),
    findRequestRevision: (pageId, requestId, identity, ref) => call<{ kind: 'page' | 'candidate'; revision: string } | null>('findRequestRevision', [pageId, requestId, identity ?? null, ref ?? null]),
    commitPage: (input) => call<{ revision: string }>('commitPage', [input]),
    saveCandidate: (input) => call<{ revision: string }>('saveCandidate', [input]),
    ensureBranch: (input) => call<{ branch: string; sha: string; created: boolean }>('ensureBranch', [input]),
    compare: (baseCommit, headCommit) => call<BranchComparison>('compare', [baseCommit, headCommit]),
  };
}
