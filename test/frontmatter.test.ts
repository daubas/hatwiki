import assert from 'node:assert/strict';
import test from 'node:test';

import { isPublicMarkdown, isPublicPagePath } from '../src/lib/collectionProjection.ts';
import { frontmatterStatus, parseMarkdownFrontmatter, wikiPageMetadata } from '../src/lib/frontmatter.ts';

const page = `---
type: Question
title: 開帳號前：我希望一次觀看最後換來什麼？
tags:
  - question
  - youtube
status: draft
stale_after: "2027-03-04"
sources:
  - id: youtube-joeman-7udewptr87m
    resource: https://www.youtube.com/watch?v=7UdewPtr87M
    title: "Joeman《網紅觀察室》ft. 陳修平"
    author: "human:joeman"
  - id: private-coread
    resource: urn:growth-wiki:private:coread
    access: private
    title: "（私有參考，不可公開取用）"
  - id: missing-resource
---

# 開帳號前

Body`;

test('parses the wiki frontmatter subset used by growth-wiki-hitl pages', () => {
  const parsed = parseMarkdownFrontmatter(page);
  assert.equal(parsed.hasFrontmatter, true);
  assert.deepEqual(parsed.data.tags, ['question', 'youtube']);
  assert.equal(parsed.body, '\n# 開帳號前\n\nBody');
  assert.deepEqual(wikiPageMetadata(parsed.data), {
    type: 'Question',
    title: '開帳號前：我希望一次觀看最後換來什麼？',
    status: 'draft',
    staleAfter: '2027-03-04',
    citations: [
      { id: 'youtube-joeman-7udewptr87m', resource: 'https://www.youtube.com/watch?v=7UdewPtr87M', title: 'Joeman《網紅觀察室》ft. 陳修平' },
      { id: 'private-coread', resource: 'urn:growth-wiki:private:coread', title: '（私有參考，不可公開取用）', access: 'private' },
    ],
  });
});

test('frontmatterStatus normalises case and reports missing frontmatter as undefined', () => {
  assert.equal(frontmatterStatus(page), 'draft');
  assert.equal(frontmatterStatus('---\ntype: X\ntitle: Y\nstatus: "Stable"\n---\n'), 'stable');
  assert.equal(frontmatterStatus('# No frontmatter'), undefined);
});

test('wikiPageMetadata keeps a trimmed public resource and filters non-HTTP values', () => {
  const parsed = parseMarkdownFrontmatter('---\nresource: " https://example.org/reference "\n---\n');
  assert.equal(wikiPageMetadata(parsed.data).resource, 'https://example.org/reference');
  assert.equal(wikiPageMetadata({ resource: 'urn:growth-wiki:private:ref' }).resource, undefined);
});

test('candidates/ leftovers are never part of the public projection or a write target', () => {
  assert.equal(isPublicPagePath('candidates/questions/a/request-1'), false);
  assert.equal(isPublicMarkdown('candidates/questions/a/request-1', '---\ntype: Q\ntitle: T\n---\n'), false);
  assert.equal(isPublicPagePath('questions/a'), true);
});
