import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGitLogOutput } from '../src/lib/wikiDates.ts';

test('parseGitLogOutput extracts createdAt, updatedAt and latestBatchDate', () => {
  const sampleLog = `
COMMIT:2026-10-21T11:00:00+08:00
M\tconcepts/h3-official-prompt-format.md
A\tconcepts/new-concept.md

COMMIT:2026-10-20T10:00:00+08:00
A\tconcepts/h3-official-prompt-format.md
A\tworkflows/old-flow.md

COMMIT:2026-10-15T09:00:00+08:00
A\tindex.md
A\tlog.md
`;

  const result = parseGitLogOutput(sampleLog);
  assert.equal(result.latestBatchDate, '2026-10-21');

  const h3 = result.pageDates.get('concepts/h3-official-prompt-format');
  assert.ok(h3);
  assert.equal(h3.updatedAt, '2026-10-21');
  assert.equal(h3.createdAt, '2026-10-20');

  const newConcept = result.pageDates.get('concepts/new-concept');
  assert.ok(newConcept);
  assert.equal(newConcept.createdAt, '2026-10-21');
  assert.equal(newConcept.updatedAt, '2026-10-21');

  const oldFlow = result.pageDates.get('workflows/old-flow');
  assert.ok(oldFlow);
  assert.equal(oldFlow.createdAt, '2026-10-20');
});

test('parseGitLogOutput handles empty stdout safely', () => {
  const result = parseGitLogOutput('');
  assert.equal(result.latestBatchDate, '');
  assert.equal(result.pageDates.size, 0);
});
