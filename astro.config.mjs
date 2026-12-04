import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { existsSync, realpathSync } from 'node:fs';

import { StalePageError } from './src/lib/editContracts.ts';
import { LOCAL_WIKI_GIT_PATH } from './src/lib/localGitClient.ts';
import { createLocalGitRepository } from './src/lib/localGitRepository.ts';
import { LOCAL_DEV_PUBLIC_REF } from './src/lib/localDevMode.ts';
import { wikiBuildRevision } from './src/lib/wikiLoader.ts';

// wiki/ 常是指向別處的符號連結；dev server 要允許讀它的實際位置，首頁才能讀 log.md。
const wikiRealPath = existsSync('./wiki') ? realpathSync('./wiki') : undefined;
const externalWikiRealPath = process.env.HATWIKI_WIKI_DIR && existsSync(process.env.HATWIKI_WIKI_DIR)
  ? realpathSync(process.env.HATWIKI_WIKI_DIR)
  : undefined;
const fsAllow = ['.', wikiRealPath, externalWikiRealPath].filter(Boolean);

// 只開放 BranchRepository 需要的操作；寫入操作在 localGitRepository 內再鎖定只准 contrib/u-<n>/wiki。
const LOCAL_GIT_OPERATIONS = new Set(['resolveRef', 'readPage', 'findRequestRevision', 'commitPage', 'saveCandidate', 'ensureBranch', 'compare']);
const LOCAL_GIT_ERRORS = new Set([
  'invalid_input', 'ref_forbidden', 'write_ref_forbidden', 'branch_not_found', 'base_ref_not_found',
  'branch_creation_conflict', 'candidates_disabled', 'local_branch_checked_out', 'local_git_unavailable',
]);

/**
 * F11：`HATWIKI_LOCAL_DEV=1` 時，用 HATWIKI_WIKI_DIR 所在的 git repo 模擬兩層分支。
 * 公開站畫面仍讀工作樹（等同已部署的 main）；編輯寫進本機 `contrib/u-1/wiki` 分支，
 * 不改工作樹、不改 main、不寫 R2。
 */
function localWikiDevPlugin() {
  const active = process.env.HATWIKI_LOCAL_DEV === '1' && Boolean(externalWikiRealPath);
  return {
    name: 'hatwiki-local-wiki-dev',
    configureServer(server) {
      if (!active || !externalWikiRealPath) return;
      const repositoryPromise = createLocalGitRepository({
        wikiDir: externalWikiRealPath,
        publicRef: process.env.HATWIKI_LOCAL_PUBLIC_REF || LOCAL_DEV_PUBLIC_REF,
      }).catch((error) => {
        console.warn(`[hatwiki] local git simulation unavailable: ${error.message}`);
        return null;
      });

      server.middlewares.use(LOCAL_WIKI_GIT_PATH, async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        const reply = (status, payload) => {
          res.statusCode = status;
          res.end(JSON.stringify(payload));
        };

        if (req.method !== 'POST') return reply(405, { ok: false, error: 'method_not_allowed' });
        // 強制 JSON：跨站的瀏覽器請求會因此需要 CORS 預檢而被擋下。
        if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
          return reply(415, { ok: false, error: 'unsupported_media_type' });
        }
        const repository = await repositoryPromise;
        if (!repository) return reply(503, { ok: false, error: 'local_git_unavailable' });

        let body;
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return reply(400, { ok: false, error: 'invalid_input' });
        }
        if (!body || typeof body.op !== 'string' || !LOCAL_GIT_OPERATIONS.has(body.op) || !Array.isArray(body.args)) {
          return reply(400, { ok: false, error: 'invalid_input' });
        }
        const args = body.args.map((value) => (value === null ? undefined : value));
        try {
          const result = await repository[body.op](...args);
          return reply(200, { ok: true, result: result ?? null });
        } catch (error) {
          if (error instanceof StalePageError || (error instanceof Error && error.message === 'stale_page')) return reply(200, { ok: false, error: 'stale_page' });
          const code = error instanceof Error && LOCAL_GIT_ERRORS.has(error.message) ? error.message : 'local_git_failed';
          if (code === 'local_git_failed') console.warn(`[hatwiki] local git ${body.op} failed: ${error instanceof Error ? error.message : error}`);
          return reply(200, { ok: false, error: code });
        }
      });
    },
  };
}

export default defineConfig({
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  session: false,
  vite: {
    define: {
      'import.meta.env.HATWIKI_BUILD_COMMIT_SHA': JSON.stringify(wikiBuildRevision(process.env)),
    },
    plugins: [localWikiDevPlugin()],
    server: {
      allowedHosts: true,
      fs: { allow: fsAllow },
    },
  },
});
