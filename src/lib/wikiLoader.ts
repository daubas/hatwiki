import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const externalWikiPatterns = [
  '{overview,CONTEXT,SCHEMA}.md',
  '{concepts,entities,methods,guides,comparisons,experiments,models,prompts,workflows,cases,facts,sources,research,questions,platforms,metrics,strategies}/**/*.md',
  '!**/raw/**',
  '!**/index.md',
  '!**/log.md',
];

export function wikiLoaderOptions(wikiDir?: string) {
  return wikiDir
    ? { base: wikiDir, pattern: externalWikiPatterns }
    : { base: './wiki', pattern: '**/*.md' };
}

export function wikiBuildRevision(env: { WIKI_COMMIT_SHA?: string; HATWIKI_WIKI_DIR?: string }): string {
  const explicit = env.WIKI_COMMIT_SHA?.trim();
  if (explicit) return explicit;
  if (env.HATWIKI_WIKI_DIR) {
    try {
      const provenance = readFileSync(join(env.HATWIKI_WIKI_DIR, '.provenance.yml'), 'utf8');
      const commit = /^commit:[ \t]*(\S+)[ \t]*\r?$/m.exec(provenance)?.[1];
      if (commit) return commit;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return 'local-fixture';
}
