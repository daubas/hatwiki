export type PublicPage = {
  pageId: string;
  title: string;
  description?: string;
  markdown: string;
  resource?: string;
  citations?: Array<{ id: string; resource: string; title?: string; access?: string; summary?: string }>;
  pendingCandidates?: number;
  status?: string;
  staleAfter?: string;
};

export function isDraftStatus(status: string | undefined): boolean {
  return status?.trim().toLowerCase() === 'draft';
}

export function isStableStatus(status: string | undefined): boolean {
  return status?.trim().toLowerCase() === 'stable';
}

export type DraftVisibility = { includeDrafts?: boolean };

/**
 * F9：全站一致的狀態過濾。預設（`includeDrafts` 未開）只收 `status === 'stable'` 白名單，
 * 排除 `draft`、`deprecated` 與缺狀態頁；開啟「含草稿」時不依狀態過濾。
 */
export function isListedStatus(status: string | undefined, options: DraftVisibility = {}): boolean {
  return options.includeDrafts === true || isStableStatus(status);
}

/** 解析 `?includeDrafts=` 或 `?drafts=`：只有 `1`／`true` 代表開啟，其餘（含缺值）一律關閉。 */
export function parseIncludeDrafts(params: URLSearchParams): boolean {
  const value = (params.get('includeDrafts') ?? params.get('drafts'))?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

// stale_after 到期（<= today，YYYY-MM-DD）只是信任訊號；無法解析的日期視為未過期。
export function isStale(staleAfter: string | undefined, today: string = new Date().toISOString().slice(0, 10)): boolean {
  const value = staleAfter?.trim().slice(0, 10);
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value) && value <= today);
}

export type PublicSearchResult = {
  pageId: string;
  title: string;
  snippet: string;
  resource?: string;
};

export type PublicSnapshot = {
  revision: string;
  pages: PublicPage[];
};

export type LinkResolution = {
  target: string;
  status: 'resolved' | 'ambiguous' | 'unresolved';
  pageId?: string;
  candidates?: string[];
};

export type PageRead = PublicPage & {
  revision: string;
  links: LinkResolution[];
  linkedPages: Array<{ pageId: string; title: string }>;
  backlinks: string[];
  backlinkPages: Array<{ pageId: string; title: string; alias?: string; snippet?: string; status?: string }>;
};

export interface PublicProjection {
  readSnapshot(): Promise<PublicSnapshot>;
}
