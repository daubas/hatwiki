import assert from 'node:assert/strict';
import test from 'node:test';
import { filterLibrary, namespaceLibraryEntries } from '../src/lib/localLibraries.ts';
import { createCollectionProjection } from '../src/lib/collectionProjection.ts';
import { buildWikiGraph } from '../src/lib/wikiGraph.ts';
import { renderWiki } from '../src/lib/renderWiki.ts';
import { createPublicWiki } from '../src/lib/publicWiki.ts';

const entries = [
  { id: 'concepts/shared', data: { title: 'Shared', sources: [{ id: 'ref', resource: '/concepts/other.md' }] }, body: '[[other]] [Other](other.md) [Root](/concepts/other.md) `[[other]]`\n```md\n[[other]]\n```' },
  { id: 'concepts/other', data: { title: 'Other' }, body: '[[shared]]' },
];

test('namespaces links and citations within their original library, preserving code', () => {
  const pages = namespaceLibraryEntries('aiark', entries);
  assert.equal(pages[0].id, 'aiark/concepts/shared');
  assert.equal(pages[0].body, '[[aiark/concepts/other|other]] [Other](/aiark/concepts/other.md) [Root](/aiark/concepts/other.md) `[[other]]`\n```md\n[[other]]\n```');
  assert.deepEqual(pages[0].data.sources, [{ id: 'ref', resource: '/aiark/concepts/other.md' }]);
  assert.equal(entries[0].body.startsWith('[[other]]'), true);
});

test('duplicate page names stay isolated for links, backlinks and library filtering', async () => {
  const combined = [...namespaceLibraryEntries('aiark', entries), ...namespaceLibraryEntries('filmmaking', entries)];
  const wiki = createPublicWiki(createCollectionProjection('test', combined));
  const page = await wiki.readPage('aiark/concepts/shared');
  assert.deepEqual(page?.backlinks, ['aiark/concepts/other']);
  assert.equal(page?.linkedPages.every((linked) => linked.pageId.startsWith('aiark/')), true);
  assert.deepEqual(filterLibrary(combined, 'filmmaking').map((item) => item.id), ['filmmaking/concepts/shared', 'filmmaking/concepts/other']);
  assert.equal(filterLibrary(combined, '').length, 4);
});

test('unknown targets cannot resolve to another library and raw evidence stays unavailable', () => {
  const [page] = namespaceLibraryEntries('aiark', [{ id: 'concepts/a', data: {}, body: '[[missing]] [raw](/raw/test.md) [site](https://example.com/a.md)' }]);
  assert.equal(page.body, '[[aiark/missing|missing]] [raw](/raw/test.md) [site](https://example.com/a.md)');
});

test('namespaced graphs keep page types and omit source summaries by default', async () => {
  const projection = createCollectionProjection('test', namespaceLibraryEntries('aiark', [
    ...entries, { id: 'sources/summary', data: { title: 'Source' }, body: '[[shared]]' },
  ]));
  const snapshot = await projection.readSnapshot();
  const graph = buildWikiGraph(snapshot);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.nodes.every((node) => node.group === 'concepts'), true);
  assert.equal(buildWikiGraph(snapshot, { includeSources: true }).nodes.length, 3);
});

test('namespaced Markdown anchors remain navigable', async () => {
  const [page] = namespaceLibraryEntries('aiark', [{ id: 'concepts/a', data: {}, body: '[Other](/concepts/other.md#section)' }]);
  assert.match(await renderWiki(page.body!, page.id), /href="\/wiki\/aiark\/concepts\/other#section"/);
});
