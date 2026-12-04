export type PublicPage = {
  pageId: string;
  title: string;
  description?: string;
  markdown: string;
  resource?: string;
  citations?: Array<{ id: string; resource: string; title?: string }>;
  pendingCandidates?: number;
  status?: string;
  staleAfter?: string;
};

export function isDraftStatus(status: string | undefined): boolean {
  return status?.trim().toLowerCase() === 'draft';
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
