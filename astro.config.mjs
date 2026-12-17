import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import { existsSync, realpathSync } from 'node:fs';

// wiki/ 常是指向別處的符號連結；dev server 要允許讀它的實際位置，首頁才能讀 log.md。
const wikiRealPath = existsSync('./wiki') ? realpathSync('./wiki') : undefined;
const knowledgeRealPath = existsSync('../../knowledge') ? realpathSync('../../knowledge') : undefined;

export default defineConfig({
  output: 'server',
  adapter: cloudflare({ imageService: 'passthrough' }),
  session: false,
  vite: {
    optimizeDeps: {
      exclude: ['@astrojs/cloudflare'],
    },
    define: { 'import.meta.env.HATWIKI_LOCAL_MULTI': JSON.stringify(process.env.HATWIKI_LOCAL_MULTI ?? '') },
    server: {
      allowedHosts: true,
      fs: {
        allow: ['.', ...(wikiRealPath ? [wikiRealPath] : []), ...(knowledgeRealPath ? [knowledgeRealPath] : [])],
      },
    },
  },
});
