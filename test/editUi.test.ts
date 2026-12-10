import assert from 'node:assert/strict';
import test from 'node:test';
import { branchEditErrorLabels, editDiff, editRequestForInput, editResultMessage, needsLatestBase, type EditUiLabels } from '../src/lib/editUi.ts';
import { NEW_PAGE_BASE_SHA, newDraftPageId, newDraftProblem, newDraftTemplate } from '../src/lib/newDraft.ts';

const labels: EditUiLabels = {
  completed: '已完成',
  unableToSubmit: '無法送出',
  status: {
    committed: '已提交',
    pending_live: '已提交候選分支，等待納入公開版本',
    conflict: '發生衝突',
    approval_required: '等待審核',
  },
  error: {
    authentication_required: '需要先登入',
    invalid_input: '內容無效',
    network_error: '網路連線失敗',
    request_conflict: '修改請求與既有請求衝突，請修改內容後再試',
    request_in_progress: '修改請求仍在處理中，請稍後再試',
    recovery_head_advanced: '頁面在復原修改時已更新，請重新載入後再試',
  },
  unknownStatus: '已收到回應',
  unknownError: '請稍後再試',
};

test('formats known edit receipts and errors without exposing machine codes', () => {
  assert.equal(editResultMessage({ ok: true, status: 'committed' }, labels), '已完成：已提交');
  assert.equal(editResultMessage({ ok: true, status: 'pending_live' }, labels), '已完成：已提交候選分支，等待納入公開版本');
  assert.equal(editResultMessage({ ok: true, status: 'approval_required' }, labels), '已完成：等待審核');
  assert.equal(editResultMessage({ ok: false, error: 'authentication_required' }, labels), '無法送出：需要先登入');
  assert.equal(editResultMessage({ ok: false, error: 'unknown_error' }, labels), '無法送出：請稍後再試');
  assert.equal(editResultMessage({ ok: true, status: 'new_status' }, labels), '已完成：已收到回應');
});

test('reuses an edit request id only when the submitted input is unchanged', () => {
  const first = editRequestForInput('first', undefined, () => 'request-1');
  assert.deepEqual(editRequestForInput('first', first, () => 'request-2'), first);
  assert.deepEqual(editRequestForInput('second', first, () => 'request-2'), { input: 'second', requestId: 'request-2' });
});

test('keeps retry errors distinct from the unknown-error fallback', () => {
  const fallback = editResultMessage({ ok: false, error: 'unknown_error' }, labels);
  for (const error of ['request_conflict', 'request_in_progress', 'recovery_head_advanced']) {
    assert.notEqual(editResultMessage({ ok: false, error }, labels), fallback);
  }
});

test('a new draft starts as status: draft in a whitelisted directory with baseSha "new"', () => {
  assert.equal(NEW_PAGE_BASE_SHA, 'new');
  assert.equal(newDraftPageId('questions', ' retention-test.md '), 'questions/retention-test');
  const content = newDraftTemplate('cases', 'A "quoted" title', new Date('2026-12-04T23:59:59Z'));
  assert.match(content, /^---\ntype: Creator Case\ntitle: "A \\"quoted\\" title"\nstatus: draft\nstale_after: "2027-03-04"\n---/);
  assert.match(content, /Open Gaps/);
  assert.equal(newDraftProblem('cases/first-case', content), null);
  assert.equal(newDraftProblem('concepts/first-case', content), 'invalid_path');
  assert.equal(newDraftProblem('cases/中文', content), 'invalid_path');
  assert.equal(newDraftProblem('cases/first-case', content.replace('status: draft', 'status: stable')), 'status_must_be_draft');
  assert.equal(newDraftProblem('cases/first-case', '# no frontmatter'), 'non_public_page');
});

test('all four draft templates use the KB types and a quoted UTC date 90 days later', () => {
  const types = {
    questions: 'Question',
    cases: 'Creator Case',
    platforms: 'Platform Guidance',
    strategies: 'Strategy Evidence',
  } as const;
  const today = new Date('2028-01-01T00:00:00Z');
  for (const directory of ['questions', 'cases', 'platforms', 'strategies'] as const) {
    const content = newDraftTemplate(directory, '', today);
    assert.ok(content.includes(`\ntype: ${types[directory]}\n`));
    assert.match(content, /^stale_after: "2028-03-31"$/m);
    assert.equal(newDraftProblem(`${directory}/first-page`, content), null);
  }
  assert.equal(today.toISOString(), '2028-01-01T00:00:00.000Z');
});

test('branch write failures have their own copy and conflicts ask for the latest base', () => {
  for (const locale of ['zh-Hant', 'en'] as const) {
    const errors = branchEditErrorLabels(locale);
    for (const code of ['edit_conflict', 'recovery_head_advanced', 'github_rate_limited', 'page_exists', 'new_page_forbidden']) assert.ok(errors[code]);
    assert.match(errors.fork_required, /GitHub.*fork.*pull request/i);
  }
  assert.equal(needsLatestBase('edit_conflict'), true);
  assert.equal(needsLatestBase('recovery_head_advanced'), true);
  assert.equal(needsLatestBase('github_rate_limited'), false);
});

test('shows only the changed line span in a minimal markdown diff', () => {
  assert.equal(editDiff('# Title\n\nOld line\nSame tail', '# Title\n\nNew line\nSame tail'), '- Old line\n+ New line');
  assert.equal(editDiff('Same', 'Same'), '');
  assert.equal(editDiff('A', 'A\nB'), '+ B');
});
