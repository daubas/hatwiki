import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { isPublicMarkdown } from './src/lib/collectionProjection.ts';
import { isCanonicalPageId } from './src/lib/editPageService.ts';

// wiki/ 常是指向別處的符號連結；dev server 要允許讀它的實際位置，首頁才能讀 log.md。
const wikiRealPath = existsSync('./wiki') ? realpathSync('./wiki') : undefined;
const externalWikiRealPath = process.env.HATWIKI_WIKI_DIR && existsSync(process.env.HATWIKI_WIKI_DIR)
  ? realpathSync(process.env.HATWIKI_WIKI_DIR)
  : undefined;
const fsAllow = ['.', wikiRealPath, externalWikiRealPath].filter(Boolean);

const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

function resolveWikiFile(wikiRoot, pageId) {
  if (!isCanonicalPageId(pageId)) return null;
  const target = path.resolve(wikiRoot, `${pageId}.md`);
  if (!target.startsWith(`${wikiRoot}${path.sep}`)) return null;
  return target;
}

function localWikiDevPlugin() {
  const active = process.env.HATWIKI_LOCAL_DEV === '1' && Boolean(externalWikiRealPath);
  return {
    name: 'hatwiki-local-wiki-dev',
    configureServer(server) {
      if (!active || !externalWikiRealPath) return;
      const wikiRoot = externalWikiRealPath;

      server.middlewares.use('/__local-wiki-file', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        const url = new URL(req.url || '/', 'http://localhost');

        if (req.method === 'GET') {
          const pageId = url.searchParams.get('pageId') ?? '';
          const filePath = resolveWikiFile(wikiRoot, pageId);
          if (!filePath) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'invalid_input' }));
            return;
          }
          if (!existsSync(filePath)) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'page_not_found' }));
            return;
          }
          const content = readFileSync(filePath, 'utf8');
          res.statusCode = 200;
          res.end(JSON.stringify({ pageId, content, baseSha: sha256Hex(content) }));
          return;
        }

        if (req.method === 'POST') {
          const chunks = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const pageId = typeof body.pageId === 'string' ? body.pageId.trim() : '';
            const baseSha = typeof body.baseSha === 'string' ? body.baseSha.trim() : '';
            const content = typeof body.content === 'string' ? body.content : '';
            const filePath = resolveWikiFile(wikiRoot, pageId);
            if (!filePath || !baseSha || !isPublicMarkdown(pageId, content)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'invalid_input' }));
              return;
            }
            if (!existsSync(filePath)) {
              res.statusCode = 404;
              res.end(JSON.stringify({ error: 'page_not_found' }));
              return;
            }
            const current = readFileSync(filePath, 'utf8');
            if (sha256Hex(current) !== baseSha) {
              res.statusCode = 409;
              res.end(JSON.stringify({ error: 'conflict' }));
              return;
            }
            writeFileSync(filePath, content, 'utf8');
            res.statusCode = 200;
            res.end(JSON.stringify({ status: 'committed', pageId, revision: sha256Hex(content) }));
          } catch {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'invalid_input' }));
          }
          return;
        }

        res.statusCode = 405;
        res.end(JSON.stringify({ error: 'method_not_allowed' }));
      });
    },
  };
}

export default defineConfig({
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  session: false,
  vite: {
    plugins: [localWikiDevPlugin()],
    server: {
      allowedHosts: true,
      fs: { allow: fsAllow },
    },
  },
});
