import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createReadingSurfaceState,
  formatResponsesAsFeedback,
  validateReadingResponse,
  validateReadingRound,
} from '../src/lib/readingSurface.ts';

function sampleRound() {
  return {
    pageId: 'platforms/youtube-performance-discovery',
    round: 1,
    questionContext: '一支片沒觸及時，先看哪三個指標？',
    summary: '先把平台公開指標拆成曝光、點擊、續看三段。',
    cards: [
      {
        id: 'p1',
        kind: 'passage' as const,
        title: '三項核心觸及指標',
        body: '先看曝光次數、曝光點閱率與續看率。',
        sourceRef: 'YouTube Reach Metrics',
        evidenceLevel: 'first_party' as const,
      },
      {
        id: 'q1',
        kind: 'question' as const,
        title: '哪一段先拿來做實測？',
        promptType: 'single_choice' as const,
        options: [
          { id: 'opt-long', label: '先拿一支長影片跑三項指標' },
          { id: 'opt-shorts', label: '先看 Shorts 留下觀看比率' },
        ],
      },
      {
        id: 'c1',
        kind: 'callout' as const,
        title: '證據界線',
        body: '官方說明定義了指標口徑，並未保證調高單一指標就能獲得推薦。',
        evidenceLevel: 'causal_unestablished' as const,
      },
      {
        id: 'd1',
        kind: 'conclusion_draft' as const,
        title: '可寫回 Wiki 的初步結論',
        draftMarkdown: '## 人類判斷\n先用同一支一般影片對照曝光、點閱與續看三指標。',
      },
    ],
  };
}

test('validateReadingRound accepts all four declarative card kinds', () => {
  const validated = validateReadingRound(sampleRound());
  assert.equal(validated.pageId, 'platforms/youtube-performance-discovery');
  assert.equal(validated.round, 1);
  assert.equal(validated.cards.length, 4);
  assert.equal(validated.cards[0].kind, 'passage');
  assert.equal(validated.cards[1].kind, 'question');
  assert.equal(validated.cards[2].kind, 'callout');
  assert.equal(validated.cards[3].kind, 'conclusion_draft');
});

test('validateReadingRound rejects invalid pageId, round, duplicate card IDs, and oversized payloads', () => {
  assert.throws(() => validateReadingRound({ ...sampleRound(), pageId: '../secret' }), /invalid_input/);
  assert.throws(() => validateReadingRound({ ...sampleRound(), pageId: 'platforms/a.md' }), /invalid_input/);
  assert.throws(() => validateReadingRound({ ...sampleRound(), round: 0 }), /invalid_input/);
  assert.throws(() => validateReadingRound({ ...sampleRound(), cards: [] }), /invalid_input/);

  const tooManyCards = Array.from({ length: 25 }, (_, index) => ({
    id: `p-${index}`,
    kind: 'passage' as const,
    title: `Card ${index}`,
    body: 'Body',
  }));
  assert.throws(() => validateReadingRound({ ...sampleRound(), cards: tooManyCards }), /invalid_input/);

  assert.throws(() => validateReadingRound({
    ...sampleRound(),
    cards: [
      { id: 'dup', kind: 'passage', title: 'A', body: '1' },
      { id: 'dup', kind: 'callout', title: 'B', body: '2' },
    ],
  }), /invalid_input/);

  assert.throws(() => validateReadingRound({
    ...sampleRound(),
    cards: [{ id: 'q-bad', kind: 'question', title: 'Pick', promptType: 'single_choice' }],
  }), /invalid_input/);

  assert.throws(() => validateReadingRound({
    ...sampleRound(),
    cards: [{ id: 'p-huge', kind: 'passage', title: 'Huge', body: 'x'.repeat(4001) }],
  }), /invalid_input/);

  const largePayloadCards = Array.from({ length: 6 }, (_, index) => ({
    id: `draft-${index}`,
    kind: 'conclusion_draft' as const,
    title: `Draft ${index}`,
    draftMarkdown: 'a'.repeat(19_000),
  }));
  assert.throws(() => validateReadingRound({ ...sampleRound(), cards: largePayloadCards }), /payload_too_large/);
});

test('validateReadingResponse validates actions, choice options, and note bounds', () => {
  const round = validateReadingRound(sampleRound());

  const valid = validateReadingResponse(round, {
    responses: [
      { cardId: 'p1', action: 'clarify_deeper', note: '曝光定義想再看細一點' },
      { cardId: 'q1', action: 'adopt', selectedOptionIds: ['opt-long'], note: '' },
    ],
    overallNote: '整體先看長影片指標',
  });
  assert.equal(valid.responses.length, 2);
  assert.equal(valid.overallNote, '整體先看長影片指標');

  assert.throws(() => validateReadingResponse(round, {
    responses: [{ cardId: 'missing', action: 'adopt' }],
  }), /invalid_input/);

  assert.throws(() => validateReadingResponse(round, {
    responses: [{ cardId: 'p1', action: 'invalid_action' }],
  }), /invalid_input/);

  assert.throws(() => validateReadingResponse(round, {
    responses: [{ cardId: 'q1', selectedOptionIds: ['opt-long', 'opt-shorts'] }],
  }), /invalid_input/);

  assert.throws(() => validateReadingResponse(round, {
    responses: [{ cardId: 'q1', selectedOptionIds: ['nonexistent'] }],
  }), /invalid_input/);

  assert.throws(() => validateReadingResponse(round, {
    responses: [{ cardId: 'p1', note: 'x'.repeat(2001) }],
  }), /invalid_input/);
});

test('createReadingSurfaceState manages rounds, submissions, serialization, and feedback formatting', () => {
  const state = createReadingSurfaceState();
  const rendered = state.renderRound(sampleRound());
  assert.deepEqual(rendered, {
    status: 'rendered',
    pageId: 'platforms/youtube-performance-discovery',
    round: 1,
    cardCount: 4,
  });

  const beforeSubmit = state.getResponses('platforms/youtube-performance-discovery');
  assert.equal(beforeSubmit.status, 'awaiting_submission');
  assert.equal(beforeSubmit.round, 1);
  assert.equal(beforeSubmit.submission, null);

  const submitted = state.submitResponse({
    responses: [
      { cardId: 'p1', action: 'clarify_deeper', note: '想再看 Shorts 差異' },
      { cardId: 'q1', action: 'adopt', selectedOptionIds: ['opt-long'] },
    ],
    overallNote: '本輪先對焦長影片。',
  }, '2026-12-02T08:00:00.000Z');

  assert.equal(submitted.version, 1);
  assert.equal(submitted.submittedAt, '2026-12-02T08:00:00.000Z');

  const afterSubmit = state.getResponses('platforms/youtube-performance-discovery');
  assert.equal(afterSubmit.status, 'submitted');
  assert.match(afterSubmit.formattedSummary, /clarify_deeper|想再看 Shorts 差異/);
  assert.match(afterSubmit.formattedSummary, /先拿一支長影片跑三項指標/);
  assert.match(afterSubmit.formattedSummary, /本輪先對焦長影片/);

  const rawJson = state.serialize();
  const rehydrated = createReadingSurfaceState();
  rehydrated.hydrate(rawJson);
  assert.deepEqual(rehydrated.getResponses('platforms/youtube-performance-discovery'), afterSubmit);

  const formatted = formatResponsesAsFeedback(validateReadingRound(sampleRound()), submitted);
  assert.match(formatted, /Round 1/);
  assert.match(formatted, /三項核心觸及指標/);
});
