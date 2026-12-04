import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { wikiBuildRevision, wikiLoaderOptions } from '../src/lib/wikiLoader.ts';

test('chooses bundled or safe external wiki loader options', () => {
  assert.deepEqual(wikiLoaderOptions(undefined), {
    base: './wiki',
    pattern: '**/*.md',
  });

  assert.deepEqual(wikiLoaderOptions('/tmp/xdxd-geo-okf-kb'), {
    base: '/tmp/xdxd-geo-okf-kb',
    pattern: [
      '{overview,CONTEXT,SCHEMA}.md',
      '{concepts,entities,methods,guides,comparisons,experiments,models,prompts,workflows,cases,facts,sources,research,questions,platforms,metrics,strategies}/**/*.md',
      '!**/raw/**',
      '!**/index.md',
      '!**/log.md',
    ],
  });
});

test('public build revision prefers the environment, then the fetched provenance, then the fixture label', (t) => {
  const wikiDir = mkdtempSync(join(tmpdir(), 'hatwiki-provenance-'));
  t.after(() => rmSync(wikiDir, { recursive: true, force: true }));
  const env = { HATWIKI_WIKI_DIR: wikiDir };
  const provenance = join(wikiDir, '.provenance.yml');
  const fetched = 'a'.repeat(40);
  const explicit = 'b'.repeat(40);
  assert.equal(wikiBuildRevision({}), 'local-fixture');
  assert.equal(wikiBuildRevision(env), 'local-fixture');
  writeFileSync(provenance, 'repo: owner/wiki\nref: main\n');
  assert.equal(wikiBuildRevision(env), 'local-fixture');
  writeFileSync(provenance, `repo: owner/wiki\r\nref: main\r\ncommit: ${fetched}\r\nfetched: 2026-12-04T00:00:00Z\r\n`);
  assert.equal(wikiBuildRevision(env), fetched);
  assert.equal(wikiBuildRevision({ ...env, WIKI_COMMIT_SHA: ' ' }), fetched);
  assert.equal(wikiBuildRevision({ ...env, WIKI_COMMIT_SHA: explicit }), explicit);
});
