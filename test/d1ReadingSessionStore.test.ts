import assert from 'node:assert/strict';
import test from 'node:test';

import { createD1ReadingSessionStore } from '../src/lib/d1ReadingSessionStore.ts';
import { validateReadingResponse, validateReadingRound } from '../src/lib/readingSurface.ts';

function fakeD1() {
  const rows = new Map<string, any>();
  const key = (userId: number, pageId: string) => `${userId}:${pageId}`;

  return {
    prepare(query: string) {
      return {
        bind(...values: unknown[]) {
          return {
            async first<T>() {
              if (query.startsWith('SELECT')) {
                const [userId, pageId] = values as [number, string];
                return (rows.get(key(userId, pageId)) ?? null) as T | null;
              }
              return null;
            },
            async run() {
              if (query.startsWith('INSERT INTO reading_sessions')) {
                const [userId, pageId, round, roundJson, responsesJson, version, updatedAt] = values as [
                  number, string, number, string, string | null, number, string,
                ];
                const existing = rows.get(key(userId, pageId));
                rows.set(key(userId, pageId), {
                  user_id: userId,
                  page_id: pageId,
                  round,
                  round_json: roundJson,
                  responses_json: responsesJson,
                  version: existing ? existing.version + 1 : version,
                  updated_at: updatedAt,
                });
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
}

test('D1 reading session store saves and loads owner-scoped round and submission', async () => {
  const store = createD1ReadingSessionStore(fakeD1(), { now: () => '2026-12-02T08:10:00.000Z' });
  const roundPayload = validateReadingRound({
    pageId: 'cases/joeman',
    round: 1,
    cards: [{ id: 'p1', kind: 'passage', title: '重點', body: '內容' }],
  });

  assert.equal(await store.get(42, 'cases/joeman'), null);

  const saved = await store.save({
    userId: 42,
    roundPayload,
    submission: null,
  });
  assert.equal(saved.version, 1);
  assert.equal(saved.round, 1);
  assert.equal(saved.submission, null);

  const submission = {
    ...validateReadingResponse(roundPayload, {
      responses: [{ cardId: 'p1', action: 'adopt', note: '同意' }],
    }),
    round: 1,
    version: 1,
    submittedAt: '2026-12-02T08:11:00.000Z',
  };
  const updated = await store.save({
    userId: 42,
    roundPayload,
    submission,
  });
  assert.equal(updated.version, 2);
  assert.equal(updated.submission?.responses[0]?.note, '同意');

  const loaded = await store.get(42, 'cases/joeman');
  assert.deepEqual(loaded, updated);
  assert.equal(await store.get(99, 'cases/joeman'), null);
});

test('D1 reading session store rejects invalid userId or pageId', async () => {
  const store = createD1ReadingSessionStore(fakeD1());
  await assert.rejects(() => store.save({
    userId: 0,
    roundPayload: {
      pageId: 'cases/joeman',
      round: 1,
      cards: [{ id: 'p1', kind: 'passage', title: 'A', body: 'B' }],
    },
    submission: null,
  }), /invalid_input/);
});
