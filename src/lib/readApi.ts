import { parseIncludeDrafts, type DraftVisibility, type PageRead, type PublicSearchResult } from './contracts.ts';

type PublicWiki = {
  searchWiki(query: string, options?: DraftVisibility): Promise<PublicSearchResult[]>;
  readPage(pageId: string): Promise<PageRead | null>;
};

export function createReadApi(wiki: PublicWiki) {
  return {
    /** `GET /api/search?q=…[&includeDrafts=1|&drafts=1]`：預設只回 `status === 'stable'`。 */
    async search(requestUrl: string | URL): Promise<Response> {
      const params = new URL(requestUrl).searchParams;
      const query = params.get('q')?.trim();
      if (!query) return Response.json({ error: 'missing_query' }, { status: 400 });
      return Response.json(await wiki.searchWiki(query, { includeDrafts: parseIncludeDrafts(params) }), { headers: { 'Cache-Control': 'no-store' } });
    },

    async read(pageId: string): Promise<Response> {
      const page = await wiki.readPage(pageId);
      if (!page) return Response.json({ error: 'not_found', pageId }, { status: 404 });
      return Response.json(page, { headers: { 'Cache-Control': 'no-store' } });
    },
  };
}
