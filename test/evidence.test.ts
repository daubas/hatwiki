import assert from 'node:assert/strict';
import test from 'node:test';

import { createCollectionProjection } from '../src/lib/collectionProjection.ts';
import { buildEvidenceCard, classifyEvidenceSource, extractOpenGaps } from '../src/lib/evidence.ts';
import { parseMarkdownFrontmatter, wikiPageMetadata } from '../src/lib/frontmatter.ts';

const markdown = `---
type: Question
title: Retention
status: draft
stale_after: "2026-01-01"
sources:
  - id: talk
    resource: https://www.youtube.com/watch?v=1
    title: Talk
  - id: interview
    resource: https://example.test/members-only
    access: private
    title: Private interview
    summary: One creator, self-reported
  - id: notes
    resource: /Users/someone/raw/notes.md
---

# Retention

## 目前證據還沒證明什麼（Open Gaps）

- No A/B test yet.

### Sample

\`\`\`
## not a heading
\`\`\`

## 演進
Later.
`;

test('builds the card from the viewed markdown and splits the two drawers', () => {
  const parsed = parseMarkdownFrontmatter(markdown);
  const card = buildEvidenceCard({ markdown: parsed.body, ...wikiPageMetadata(parsed.data) }, '2026-12-04');

  assert.equal(card.status, 'draft');
  assert.equal(card.staleAfter, '2026-01-01');
  assert.equal(card.stale, true);
  assert.deepEqual(card.publicSources, [
    { drawer: 'public', id: 'talk', title: 'Talk', href: 'https://www.youtube.com/watch?v=1', external: true },
  ]);
  assert.deepEqual(card.privateSources, [
    { drawer: 'private', id: 'interview', title: 'Private interview', summary: 'One creator, self-reported' },
    { drawer: 'private', id: 'notes', title: 'notes' },
  ]);
  // 私人抽屜不得帶出原始 resource（網址或本機路徑）。
  assert.doesNotMatch(JSON.stringify(card.privateSources), /members-only|\/Users\//);
  assert.match(card.openGaps, /^- No A\/B test yet\./);
  assert.match(card.openGaps, /## not a heading/);
  assert.doesNotMatch(card.openGaps, /演進|Later/);
});

test('fails closed for anything that is not publicly verifiable', () => {
  for (const resource of ['urn:x:1', '/raw/a.md', 'file:///tmp/a', 'http://localhost:3000/a', 'https://user:pw@example.test/', '/Users/me/a.md']) {
    assert.equal(classifyEvidenceSource({ id: 's', resource }).drawer, 'private', resource);
  }
  assert.equal(classifyEvidenceSource({ id: 's', resource: 'https://example.test/', access: 'members' }).drawer, 'private');
  assert.equal(classifyEvidenceSource({ id: 's', resource: 'urn:x', title: '/Users/me/secret.md' }).title, 's');
  assert.deepEqual(classifyEvidenceSource({ id: 'w', resource: '/questions/a.md' }), {
    drawer: 'public', id: 'w', title: 'w', href: '/wiki/questions/a', external: false,
  });
});

test('reports no gaps when the page has no such section', () => {
  assert.equal(extractOpenGaps('# Title\n\nBody'), '');
  assert.equal(extractOpenGaps('## Open gaps\nOne'), 'One');
});

test('the public projection keeps access and summary so private sources stay private', async () => {
  const projection = createCollectionProjection('rev', [{
    id: 'questions/a',
    data: { title: 'A', sources: [{ id: 'p', resource: 'https://example.test/p', access: 'private', summary: 'Short' }] },
  }]);
  const [page] = (await projection.readSnapshot()).pages;
  assert.equal(buildEvidenceCard(page).privateSources.length, 1);
  assert.equal(buildEvidenceCard(page).publicSources.length, 0);
});

test('treats .ts.net hosts as private and deduplicates normalized page.resource against private citations', () => {
  assert.equal(classifyEvidenceSource({ id: 'ts', resource: 'http://mac-mini.tail1234.ts.net:3085/review' }).drawer, 'private');
  assert.equal(classifyEvidenceSource({ id: 'ts-bare', resource: 'https://mac-mini.ts.net/app' }).drawer, 'private');

  const cardHttps = buildEvidenceCard({
    markdown: '# Page',
    resource: 'https://Example.TEST:443/members-only',
    citations: [{ id: 'interview', resource: 'https://example.test/members-only', access: 'private', title: 'Private interview' }],
  });
  assert.equal(cardHttps.publicSources.length, 0);
  assert.equal(cardHttps.privateSources.length, 1);

  const cardHttp = buildEvidenceCard({
    markdown: '# Page',
    resource: 'http://Example.TEST:80/members-only',
    citations: [{ id: 'interview', resource: 'http://example.test/members-only', access: 'private', title: 'Private interview' }],
  });
  assert.equal(cardHttp.publicSources.length, 0);
  assert.equal(cardHttp.privateSources.length, 1);
});
