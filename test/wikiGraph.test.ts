import assert from 'node:assert/strict';
import test from 'node:test';
import type { PublicSnapshot } from '../src/lib/contracts.ts';
import { buildLocalWikiGraph as buildLocal, buildWikiGraph as build, type WikiGraphOptions } from '../src/lib/wikiGraph.ts';

// 這些測試關心連結與尺寸計算；預設的 `status === 'stable'` 白名單另外在檔案末端驗證，
// 所以沒寫狀態的頁面在這裡補成 stable（明確寫了 draft 的頁不動）。
const stamp = (snapshot: PublicSnapshot): PublicSnapshot => ({
  ...snapshot,
  pages: snapshot.pages.map((page) => ({ status: 'stable', ...page })),
});
const buildWikiGraph = (snapshot: PublicSnapshot, options?: WikiGraphOptions) => build(stamp(snapshot), options);
const buildLocalWikiGraph = (snapshot: PublicSnapshot, pageId: string) => buildLocal(stamp(snapshot), pageId);

test('the default graph lists only status: stable pages; includeDrafts lifts the whitelist', () => {
  const snapshot: PublicSnapshot = { revision: 'status', pages: [
    { pageId: 'guides/stable', title: 'Stable', markdown: '[[guides/draft]] [[guides/plain]]', status: 'Stable' },
    { pageId: 'guides/draft', title: 'Draft', markdown: '', status: 'draft' },
    { pageId: 'guides/plain', title: 'No status', markdown: '' },
    { pageId: 'guides/old', title: 'Old', markdown: '', status: 'deprecated' },
  ] };
  assert.deepEqual(build(snapshot).nodes.map((node) => node.id), ['guides/stable']);
  assert.deepEqual(build(snapshot).edges, []);
  assert.deepEqual(build(snapshot, { includeDrafts: true }).nodes.map((node) => node.id), ['guides/stable', 'guides/draft', 'guides/plain']);
  assert.deepEqual(buildLocal(snapshot, 'guides/stable').nodes.map((node) => node.id), ['guides/stable']);
  assert.deepEqual(buildLocal(snapshot, 'guides/stable', { includeDrafts: true }).nodes.map((node) => node.id), ['guides/stable', 'guides/draft', 'guides/plain']);
});

test('builds canonical page nodes and resolved link edges for a snapshot', () => {
  const graph = buildWikiGraph({
    revision: 'rev-1',
    pages: [
      {
        pageId: 'guides/one',
        title: 'One',
        markdown: 'See [[topics/two]].',
      },
      {
        pageId: 'topics/two',
        title: 'Two',
        markdown: '',
      },
    ],
  });

  assert.deepEqual(graph, {
    revision: 'rev-1',
    nodes: [
      { id: 'guides/one', title: 'One', group: 'guides', backlinks: 0, connections: 1 },
      { id: 'topics/two', title: 'Two', group: 'topics', backlinks: 1, connections: 1 },
    ],
    edges: [{ source: 'guides/one', target: 'topics/two' }],
  });
});

test('counts backlinks and unique connections for graph sizing', () => {
  const graph = buildWikiGraph({
    revision: 'rev-counts',
    pages: [
      { pageId: 'one', title: 'One', markdown: '[[two]] [[three]]' },
      { pageId: 'two', title: 'Two', markdown: '[[one]]' },
      { pageId: 'three', title: 'Three', markdown: '[[two]]' },
    ],
  });

  assert.deepEqual(graph.nodes, [
    { id: 'one', title: 'One', group: 'root', backlinks: 1, connections: 2 },
    { id: 'two', title: 'Two', group: 'root', backlinks: 2, connections: 2 },
    { id: 'three', title: 'Three', group: 'root', backlinks: 1, connections: 2 },
  ]);
});

test('deduplicates edges and omits missing or ambiguous links', () => {
  const graph = buildWikiGraph({
    revision: 'rev-2',
    pages: [
      {
        pageId: 'guides/one',
        title: 'One',
        markdown: '[[topics/two]] [[topics/two]] [[missing]] [[shared]]',
      },
      { pageId: 'topics/two', title: 'Two', markdown: '' },
      { pageId: 'archive/shared', title: 'Archived shared', markdown: '' },
      { pageId: 'concepts/shared', title: 'Shared concept', markdown: '' },
    ],
  });

  assert.deepEqual(graph.edges, [{ source: 'guides/one', target: 'topics/two' }]);
});

test('resolves a bare WikiLink only when its basename is unique', () => {
  const graph = buildWikiGraph({
    revision: 'rev-3',
    pages: [
      {
        pageId: 'guides/one',
        title: 'One',
        markdown: '[[unique]] [[shared]]',
      },
      { pageId: 'topics/unique', title: 'Unique', markdown: '' },
      { pageId: 'archive/shared', title: 'Archived shared', markdown: '' },
      { pageId: 'concepts/shared', title: 'Shared concept', markdown: '' },
    ],
  });

  assert.deepEqual(graph.edges, [{ source: 'guides/one', target: 'topics/unique' }]);
});

test('includes resolved standard Markdown links and ignores external image links', () => {
  const graph = buildWikiGraph({
    revision: 'rev-4',
    pages: [
      {
        pageId: 'guides/one',
        title: 'One',
        markdown: '[Two](/topics/two.md#details) [External](https://example.test/two) ![Image](https://example.test/image.png)',
      },
      { pageId: 'topics/two', title: 'Two', markdown: '' },
    ],
  });

  assert.deepEqual(graph.edges, [{ source: 'guides/one', target: 'topics/two' }]);
});

test('deduplicates root-relative and valid parent-relative Markdown links', () => {
  const graph = buildWikiGraph({
    revision: 'rev-5',
    pages: [
      {
        pageId: 'guides/one',
        title: 'One',
        markdown: '[HatWiki](/concepts/hatwiki.md) [Escape](../concepts/hatwiki.md)',
      },
      { pageId: 'concepts/hatwiki', title: 'HatWiki', markdown: '' },
    ],
  });

  assert.deepEqual(graph.edges, [{ source: 'guides/one', target: 'concepts/hatwiki' }]);
});

test('graph nodes carry the first path segment as their group', () => {
  const graph = buildWikiGraph({
    revision: 'r1',
    pages: [
      { pageId: 'entities/a', title: 'A', markdown: '' },
      { pageId: 'facts/b', title: 'B', markdown: '' },
    ],
  } as never);
  assert.deepEqual(graph.nodes.map((n) => n.group), ['entities', 'facts']);
});

test('local graph includes incoming and outgoing neighbors but excludes two-hop pages', () => {
  const graph = buildLocalWikiGraph({ revision: 'local', pages: [
    { pageId: 'center', title: 'Center', markdown: '[[outgoing]]' },
    { pageId: 'incoming', title: 'Incoming', markdown: '[[center]] [[outgoing]]' },
    { pageId: 'outgoing', title: 'Outgoing', markdown: '[[distant]]' },
    { pageId: 'distant', title: 'Distant', markdown: '' },
    { pageId: 'draft', title: 'Draft', markdown: '[[center]]', status: 'draft' },
  ] }, 'center');
  assert.deepEqual(graph.nodes.map((node) => node.id), ['center', 'incoming', 'outgoing']);
  assert.equal(graph.edges.length, 3);
  assert.equal(graph.nodes.find((node) => node.id === 'outgoing')?.connections, 2);
});

test('local graph retains a draft focus without guessing ambiguous bare links', () => {
  const graph = buildLocalWikiGraph({ revision: 'draft-local', pages: [
    { pageId: 'sources/note', title: 'Draft focus', markdown: '[[topic]]', status: 'draft' },
    { pageId: 'concepts/topic', title: 'Topic', markdown: '[[sources/note]]' },
    { pageId: 'sources/topic', title: 'Other draft', markdown: '[[sources/note]]', status: 'draft' },
  ] }, 'sources/note');
  assert.deepEqual(graph.nodes.map((node) => node.id), ['sources/note', 'concepts/topic']);
  assert.deepEqual(graph.edges, [{ source: 'concepts/topic', target: 'sources/note' }]);
});

test('local graph retains an isolated page and handles an absent focus', () => {
  const snapshot = { revision: 'isolated', pages: [{ pageId: 'alone', title: 'Alone', markdown: '' }] };
  assert.deepEqual(buildLocalWikiGraph(snapshot, 'alone').nodes.map((node) => node.id), ['alone']);
  assert.deepEqual(buildLocalWikiGraph(snapshot, 'missing'), { revision: 'isolated', nodes: [], edges: [] });
});
