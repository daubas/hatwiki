import assert from 'node:assert/strict';
import test from 'node:test';

import {
  handleGetReadingSessionRequest,
  handleSaveReadingSessionRequest,
} from '../src/lib/readingSessionHttp.ts';

const actor = { userId: 7, login: 'paul' };

test('reading session HTTP handlers enforce auth, origin, and validation', async () => {
  const unauthGet = await handleGetReadingSessionRequest(null, 'cases/joeman', async () => null);
  assert.equal(unauthGet.status, 401);

  const missing = await handleGetReadingSessionRequest(actor, 'cases/joeman', async () => null);
  assert.equal(missing.status, 404);

  const invalidPage = await handleGetReadingSessionRequest(actor, '../bad', async () => null);
  assert.equal(invalidPage.status, 400);

  const crossOrigin = await handleSaveReadingSessionRequest(
    new Request('https://hatwiki.test/api/reading-sessions/cases/joeman', {
      method: 'PUT',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: '{}',
    }),
    actor,
    'cases/joeman',
    async () => {
      throw new Error('should not be called');
    },
  );
  assert.equal(crossOrigin.status, 403);
});

test('reading session HTTP PUT validates and saves reading round and responses', async () => {
  let savedInput: any;
  const response = await handleSaveReadingSessionRequest(
    new Request('https://hatwiki.test/api/reading-sessions/cases/joeman', {
      method: 'PUT',
      headers: { Origin: 'https://hatwiki.test', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundPayload: {
          pageId: 'cases/joeman',
          round: 1,
          cards: [{ id: 'p1', kind: 'passage', title: '重點', body: '段落內容' }],
        },
        submission: {
          responses: [{ cardId: 'p1', action: 'clarify_deeper', note: '再拆細' }],
        },
      }),
    }),
    actor,
    'cases/joeman',
    async (input) => {
      savedInput = input;
      return {
        pageId: input.roundPayload.pageId,
        round: input.roundPayload.round,
        roundPayload: input.roundPayload,
        submission: input.submission,
        version: 1,
        updatedAt: '2026-12-02T08:12:00.000Z',
      };
    },
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  const body = await response.json() as any;
  assert.equal(body.round, 1);
  assert.equal(savedInput.userId, 7);
  assert.equal(savedInput.submission.responses[0].action, 'clarify_deeper');
});
