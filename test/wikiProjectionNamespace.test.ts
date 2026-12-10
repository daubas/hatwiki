import assert from 'node:assert/strict';
import test from 'node:test';

import { getWikiPublicRef } from '../src/lib/wikiRepositoryConfig.ts';

test('falls back to WIKI_REF when no public ref is configured', () => {
  assert.equal(getWikiPublicRef({ WIKI_REF: 'main' }), 'main');
  assert.equal(getWikiPublicRef({ WIKI_REF: 'main', WIKI_PUBLIC_REF: undefined }), 'main');
});

test('rejects unsafe public refs', () => {
  for (const ref of ['', ' ', 'wiki live', '../main', 'main@{1}', '.hidden', 'release.lock', 'main?raw=1']) {
    assert.throws(
      () => getWikiPublicRef({ WIKI_REF: 'main', WIKI_PUBLIC_REF: ref }),
      /Wiki repository is not configured/,
      `expected unsafe ref to be rejected: ${ref}`,
    );
  }
});
