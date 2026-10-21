import { defineMiddleware } from 'astro:middleware';
import { isLocalMultiWiki } from './lib/wikiEntries.ts';

export const onRequest = defineMiddleware(({ request, url }, next) => {
  if (!isLocalMultiWiki) return next();
  if (url.pathname === '/api/session') return Response.json({ actor: null });
  if (url.pathname.startsWith('/api/') && !/^\/api\/(search|pages\/.+)$/.test(url.pathname)) return Response.json({ error: 'local_read_only' }, { status: 403 });
  if (!['GET', 'HEAD'].includes(request.method)) return Response.json({ error: 'local_read_only' }, { status: 405 });
  if (/^\/(auth|edit|workbench|sources)(\/|$)/.test(url.pathname)) return new Response('本機知識庫目前提供唯讀瀏覽。', { status: 403 });
  return next();
});
