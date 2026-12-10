import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { draftsCookie, readDraftsCookie, reconcileDraftsPreference, resolveDraftsPreference } from '../src/lib/draftsPreference.ts';
import { createReadApi } from '../src/lib/readApi.ts';

const url = (query = '') => `https://wiki.test/wiki${query}`;

test('defaults to stable only, then cookie, with ?drafts= overriding both', () => {
  assert.deepEqual(resolveDraftsPreference({ url: url() }), { includeDrafts: false, source: 'default' });
  assert.deepEqual(resolveDraftsPreference({ url: url(), deploymentDefault: '0' }), { includeDrafts: false, source: 'default' });
  assert.deepEqual(resolveDraftsPreference({ url: url(), cookie: 'a=1; hatwiki_drafts=1' }), { includeDrafts: true, source: 'cookie' });
  assert.deepEqual(resolveDraftsPreference({ url: url('?drafts=0'), cookie: 'hatwiki_drafts=1' }), { includeDrafts: false, source: 'url' });
  assert.deepEqual(resolveDraftsPreference({ url: url('?drafts=1') }), { includeDrafts: true, source: 'url' });
  assert.deepEqual(resolveDraftsPreference({ url: url('?drafts=yes'), cookie: 'hatwiki_drafts=bad' }), { includeDrafts: false, source: 'default' });
});

test('the preference cookie is site-wide, persistent and readable back', () => {
  const cookie = draftsCookie(true, true);
  assert.match(cookie, /Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/);
  assert.equal(readDraftsCookie(cookie.split(';')[0]), true);
  assert.equal(readDraftsCookie(draftsCookie(false, false).split(';')[0]), false);
});

test('localStorage restores a lost cookie and mirrors an existing one', () => {
  assert.deepEqual(reconcileDraftsPreference({ includeDrafts: false, source: 'default' }, '1'), { writeCookie: true, reload: true });
  assert.deepEqual(reconcileDraftsPreference({ includeDrafts: false, source: 'default' }, '0'), { writeCookie: false, reload: false });
  assert.deepEqual(reconcileDraftsPreference({ includeDrafts: false, source: 'default' }, null), { reload: false });
  assert.deepEqual(reconcileDraftsPreference({ includeDrafts: true, source: 'cookie' }, '0'), { writeStorage: true, reload: false });
  assert.deepEqual(reconcileDraftsPreference({ includeDrafts: false, source: 'url' }, '1'), { reload: false });
});

test('the search API follows the same cookie when no flag is passed', async () => {
  const seen: Array<boolean | undefined> = [];
  const api = createReadApi({
    searchWiki: async (_query, options) => { seen.push(options?.includeDrafts); return []; },
    readPage: async () => null,
  });
  await api.search('https://wiki.test/api/search?q=x', { cookie: 'hatwiki_drafts=1' });
  await api.search('https://wiki.test/api/search?q=x&includeDrafts=0', { cookie: 'hatwiki_drafts=1' });
  await api.search('https://wiki.test/api/search?q=x', {});
  assert.deepEqual(seen, [true, false, false]);
});

test('the growth-wiki-hitl deployment shows only stable pages by default', async () => {
  const raw = await readFile(new URL('../wrangler.growth-wiki-hitl.jsonc', import.meta.url), 'utf8');
  const vars = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, '')).vars;
  assert.equal(resolveDraftsPreference({ url: url(), deploymentDefault: vars.WIKI_SHOW_DRAFTS }).includeDrafts, false);
});
