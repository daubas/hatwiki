import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicWiki } from '../src/lib/publicWiki.ts';
import { publicProjection } from './fixtures/public-wiki.ts';

test('readPage returns a canonical page with its revision, citations, candidates, and exact-path link', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.equal(page.revision, '9c0ffee');
  assert.deepEqual(page.citations, [{ id: 'source-1', resource: 'https://example.test/source', title: 'Public source' }]);
  assert.equal(page.pendingCandidates, 2);
  assert.deepEqual(page.links[0], { target: 'concepts/shared', status: 'resolved', pageId: 'concepts/shared' });
  assert.deepEqual(page.linkedPages[0], { pageId: 'concepts/shared', title: 'Shared concept' });
});

test('readPage resolves a bare WikiLink only when its basename is unique', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.deepEqual(page.links[1], { target: 'unique', status: 'resolved', pageId: 'topics/unique' });
});

test('readPage exposes ambiguous and unresolved WikiLinks instead of guessing', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.equal(page.links[2].status, 'ambiguous');
  assert.deepEqual([...page.links[2].candidates ?? []].sort(), ['archive/shared', 'concepts/shared']);
  assert.deepEqual(page.links[3], { target: 'missing-page', status: 'unresolved' });
});

test('readPage derives backlinks from resolved links in the same snapshot', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.deepEqual(page.backlinks, ['notes/reviewer']);
  assert.deepEqual(page.backlinkPages, [{ pageId: 'notes/reviewer', title: 'Review note', snippet: 'overview' }]);
});

test('searchWiki finds only projected pages whose public text matches the query', async () => {
  const wiki = createPublicWiki(publicProjection);

  const pages = await wiki.searchWiki('comet');

  assert.deepEqual(pages.map((page) => ({ pageId: page.pageId, title: page.title })), [
    { pageId: 'topics/unique', title: 'Unique topic' },
  ]);
  assert.equal('markdown' in pages[0], false);
  assert.match(pages[0].snippet, /comet/);
});

test('searchWiki caps results and returns short snippets', async () => {
  const wiki = createPublicWiki({
    async readSnapshot() {
      return {
        revision: 'r1',
        pages: Array.from({ length: 10 }, (_, index) => ({
          pageId: `topics/${index}`,
          title: `Topic ${index}`,
          markdown: `A searchable comet page with supporting detail ${'x'.repeat(300)}.`,
          status: 'stable',
        })),
      };
    },
  });

  const pages = await wiki.searchWiki('comet');

  assert.equal(pages.length, 8);
  assert.ok(pages.every((page) => page.snippet.length <= 182));
});

test('readPage normalizes internal Markdown paths and applies the WikiLink ambiguity rules', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  const markdownLinks = page.links.slice(4);
  assert.deepEqual(markdownLinks[0], { target: 'concepts/shared', status: 'resolved', pageId: 'concepts/shared' });
  assert.equal(markdownLinks[1].status, 'ambiguous');
  assert.deepEqual([...markdownLinks[1].candidates ?? []].sort(), ['archive/shared', 'concepts/shared']);
  assert.deepEqual(markdownLinks[2], { target: 'guides/missing-page', status: 'unresolved' });
  assert.equal(markdownLinks.some((link) => link.target === 'https://example.test/source'), false);
});

test('readPage resolves root-relative Markdown paths but rejects traversal paths', async () => {
  const wiki = createPublicWiki(publicProjection);

  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.deepEqual(page.links.find((link) => link.target === 'concepts/hatwiki'), {
    target: 'concepts/hatwiki',
    status: 'resolved',
    pageId: 'concepts/hatwiki',
  });
  assert.equal(page.links.some((link) => link.target.includes('..')), false);
});

test('readPage does not report intentionally private raw evidence as a broken Wiki link', async () => {
  const wiki = createPublicWiki(publicProjection);
  const page = await wiki.readPage('guides/overview');

  assert.ok(page);
  assert.equal(page.links.some((link) => link.target.startsWith('raw/')), false);
});
