import assert from 'node:assert/strict';
import test from 'node:test';

import type { BranchContext } from '../src/lib/branchApi.ts';
import { isBranchWorkspaceEnabled, loadBranchView, overlayBranchPage } from '../src/lib/branchView.ts';
import { branchBarState, parseBranchView, webMcpStatusText, wikiViewHref } from '../src/lib/coeditBar.ts';
import type { BranchRepository } from '../src/lib/editContracts.ts';
import { buildEvidenceCard } from '../src/lib/evidence.ts';
import { nextGraphSize, observeElementResize } from '../src/lib/graphInteraction.ts';

const resource = 'https://example.org/reference';
const draft = `---\ntype: Question\ntitle: New draft\nstatus: draft\nresource: ${resource}\n---\n\n# New draft\n`;

function context(refs: Record<string, string>): BranchContext {
  const repository: BranchRepository = {
    resolveRef: async (ref) => refs[ref] ?? null,
    readPage: async (pageId, ref) => ref === 'head' && pageId === 'questions/new' ? { sha: 'blob', content: draft } : null,
    findRequestRevision: async () => null,
    commitPage: async () => { throw new Error('unexpected write'); },
    saveCandidate: async () => { throw new Error('unexpected write'); },
    ensureBranch: async () => { throw new Error('unexpected write'); },
    compare: async () => ({ aheadBy: 1, behindBy: 0, mergeBaseSha: 'base', files: [] }),
  };
  return { repository, publicRef: 'main', contributorRef: 'contrib/u-1/wiki' };
}

const withBranch = context({ main: 'base', 'contrib/u-1/wiki': 'head' });

test('loads an unmerged draft from the personal branch and overlays it on the public snapshot', async () => {
  const loaded = await loadBranchView(withBranch, 'questions/new', 'mine');
  assert.equal(loaded.kind, 'mine');
  if (loaded.kind !== 'mine') return;
  assert.deepEqual([loaded.page.title, loaded.page.status, loaded.page.ref, loaded.page.commitSha, loaded.page.baseSha], ['New draft', 'draft', 'contrib/u-1/wiki', 'head', 'blob']);
  const snapshot = overlayBranchPage({ revision: 'r', pages: [] }, loaded.page);
  assert.deepEqual(snapshot.pages.map((page) => page.pageId), ['questions/new']);
  assert.equal(loaded.page.resource, resource);
  assert.equal(snapshot.pages[0].resource, resource);
});

test('diff view shows an added page, and nothing when the branch does not exist yet', async () => {
  const added = await loadBranchView(withBranch, 'questions/new', 'diff');
  assert.equal(added.kind, 'diff');
  if (added.kind === 'diff') {
    assert.match(added.lines, /^\+ ---\n\+ type: Question/);
    assert.equal(added.page?.resource, resource);
    assert.ok(added.page);
    const [source] = buildEvidenceCard(added.page).publicSources;
    assert.equal(source?.drawer === 'public' && source.href, resource);
  }

  const none = await loadBranchView(context({ main: 'base' }), 'questions/new', 'diff');
  assert.equal(none.kind === 'diff' && none.lines, '');
  assert.deepEqual(await loadBranchView(withBranch, 'questions/absent', 'mine'), { kind: 'missing' });
});

test('branch workspace needs contributor mode or the local dev simulation', () => {
  assert.equal(isBranchWorkspaceEnabled({ WIKI_BRANCH_MODE: 'contributor' }, false), true);
  assert.equal(isBranchWorkspaceEnabled({ HATWIKI_LOCAL_DEV: '1' }, true), true);
  assert.equal(isBranchWorkspaceEnabled({ HATWIKI_LOCAL_DEV: '1' }, false), false);
});

test('co-edit bar: view links, WebMCP status and the PR link gate', () => {
  assert.equal(parseBranchView('mine'), 'mine');
  assert.equal(parseBranchView('contrib/u-2/wiki'), 'public');
  assert.equal(wikiViewHref('questions/a b', 'diff', 'en'), '/wiki/questions/a%20b?view=diff&lang=en');
  assert.equal(webMcpStatusText({ supported: true, toolCount: 4 }, 'zh-Hant'), 'WebMCP：4 個工具');
  assert.match(webMcpStatusText({ supported: false, toolCount: 0 }, 'zh-Hant'), /document\.modelContext/);

  const pullRequestUrl = 'https://github.com/o/r/compare/main...contrib/u-1/wiki?expand=1';
  assert.equal(branchBarState({ aheadBy: 2, behindBy: 0, pullRequestUrl })?.pullRequestUrl, pullRequestUrl);
  assert.equal(branchBarState({ aheadBy: 0, behindBy: 0, pullRequestUrl })?.pullRequestUrl, undefined);
  assert.equal(branchBarState({ aheadBy: 1, behindBy: 0, pullRequestUrl: 'javascript:alert(1)' })?.pullRequestUrl, undefined);
  assert.equal(branchBarState({ error: 'x' }), null);
});

test('F12: a hidden graph keeps its size and is re-measured once visible', () => {
  const fallback = { width: 760, height: 560 };
  assert.equal(nextGraphSize({ clientWidth: 0, clientHeight: 0 }, fallback), null);
  assert.deepEqual(nextGraphSize({ clientWidth: 280, clientHeight: 240 }, fallback), { width: 280, height: 240 });
  assert.equal(nextGraphSize({ clientWidth: 760, clientHeight: 560 }, fallback), null);

  const events: string[] = [];
  let notify = () => {};
  class FakeObserver {
    constructor(callback: () => void) { notify = callback; }
    observe() { events.push('observe'); }
    disconnect() { events.push('disconnect'); }
  }
  const stop = observeElementResize({} as Element, () => events.push('resize'), FakeObserver);
  notify();
  stop();
  assert.deepEqual(events, ['observe', 'resize', 'disconnect']);
});
