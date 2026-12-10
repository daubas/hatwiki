export type EditActor = {
  userId: number;
  login: string;
  agent?: string;
};

export class StalePageError extends Error {
  constructor() {
    super('stale_page');
  }
}

/** `baseSha` 填這個值代表「新建頁面」：該路徑在個人分支上必須尚不存在。 */
export const NEW_PAGE_BASE_SHA = 'new';

export type EditPageInput = {
  requestId: string;
  pageId: string;
  baseSha: string;
  content: string;
  reason: string;
  ref?: string;
};

export type RepositoryPage = {
  sha: string;
  content: string;
};

export type EditReceipt = {
  requestId: string;
  status: 'committed' | 'pending_live' | 'conflict' | 'approval_required';
  revision?: string;
  candidateRevision?: string;
  /** 衝突時分支上目前的 blob sha（只在當次回應提供，不寫入 D1）。 */
  currentBaseSha?: string | null;
  pageUrl?: string;
  revisionUrl?: string;
  changes?: import('./inspectChanges.ts').WikiChangeSummary;
};

export type EditReceiptBinding = {
  actorUserId: number;
  pageId: string;
  inputSha256: string;
};

export type StoredEditReceipt = EditReceipt & {
  actorUserId: number | null;
  pageId: string | null;
  inputSha256: string | null;
};

export interface WikiRepository {
  readPage(pageId: string, ref?: string): Promise<RepositoryPage | null>;
  findRequestRevision(pageId: string, requestId: string, identity?: { actorUserId: number }, ref?: string): Promise<{ kind: 'page' | 'candidate'; revision: string } | null>;
  /** `baseSha` 省略代表新建檔案；檔案已存在時必須丟 `StalePageError`。 */
  commitPage(input: { pageId: string; baseSha?: string; content: string; message: string; ref?: string }): Promise<{ revision: string }>;
  saveCandidate(input: { pageId: string; content: string; requestId: string; message: string; ref?: string }): Promise<{ revision: string }>;
}

export type BranchComparisonFile = {
  /** 相對於 wiki 內容根目錄的路徑（例如 `questions/foo.md`）。 */
  path: string;
  status: 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  additions: number;
  deletions: number;
  previousPath?: string;
};

export type BranchComparison = {
  aheadBy: number;
  behindBy: number;
  mergeBaseSha: string | null;
  files: BranchComparisonFile[];
};

/** 分支讀取與比對需要的額外能力：GitHub 與本機 git 模擬都實作同一套。 */
export interface BranchRepository extends WikiRepository {
  resolveRef(ref: string): Promise<string | null>;
  ensureBranch(input: { branch: string; baseRef?: string }): Promise<{ branch: string; sha: string; created: boolean }>;
  compare(baseCommit: string, headCommit: string): Promise<BranchComparison>;
}

export interface EditReceiptStore {
  get(requestId: string): Promise<StoredEditReceipt | null>;
  claim(requestId: string, binding: EditReceiptBinding): Promise<{ status: 'claimed'; token: string } | { status: 'in_progress' | 'conflict' }>;
  put(receipt: EditReceipt, binding: EditReceiptBinding, claimToken: string): Promise<void>;
  /** 放掉自己持有的請求租約，讓同一個 requestId 可以立即重試（例如 429 或 409 之後）。 */
  release?(requestId: string, claimToken: string): Promise<void>;
}

export type EditPolicy = {
  protectedPaths: string[];
  largeEditThreshold: number;
};
