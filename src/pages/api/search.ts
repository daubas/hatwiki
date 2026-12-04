import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { createReadApi } from '../../lib/readApi.ts';
import { getSiteWiki } from '../../lib/siteWiki.ts';

export const GET: APIRoute = async ({ request }) => createReadApi(await getSiteWiki()).search(request.url, {
  cookie: request.headers.get('Cookie'),
  deploymentDefault: (env as Record<string, string | undefined>).WIKI_SHOW_DRAFTS,
});
