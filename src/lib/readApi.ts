import { parseIncludeDrafts, type DraftVisibility, type PageRead, type PublicSearchResult } from './contracts.ts';
import { resolveDraftsPreference } from './draftsPreference.ts';

type PublicWiki = {
  searchWiki(query: string, options?: DraftVisibility): Promise<PublicSearchResult[]>;
  readPage(pageId: string): Promise<PageRead | null>;
};

export function createReadApi(wiki: PublicWiki) {
  return {
    /**
     * `GET /api/search?q=…[&includeDrafts=1|&drafts=1]`：預設只回 `status === 'stable'`。
     * 沒帶參數時沿用全站偏好 Cookie（與頁面渲染一致）。
     */
    async search(requestUrl: string | URL, preference: { cookie?: string | null; deploymentDefault?: string } = {}): Promise<Response> {
      const url = new URL(requestUrl);
      const params = url.searchParams;
      const query = params.get('q')?.trim();
      if (!query) return Response.json({ error: 'missing_query' }, { status: 400 });
      const includeDrafts = params.has('includeDrafts') || params.has('drafts')
        ? parseIncludeDrafts(params)
        : resolveDraftsPreference({ url, ...preference }).includeDrafts;
      return Response.json(await wiki.searchWiki(query, { includeDrafts }), { headers: { 'Cache-Control': 'no-store' } });
    },

    async read(pageId: string): Promise<Response> {
      const page = await wiki.readPage(pageId);
      if (!page) return Response.json({ error: 'not_found', pageId }, { status: 404 });
      return Response.json(page, { headers: { 'Cache-Control': 'no-store' } });
    },
  };
}
