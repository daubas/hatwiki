import { isCanonicalPageId } from './editPageService.ts';
import {
  assertPayloadSizeWithinLimit,
  validateReadingResponse,
  validateReadingRound,
  type ReadingRoundPayload,
  type ReadingSubmission,
} from './readingSurface.ts';

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<unknown>;
};

type D1DatabaseLike = {
  prepare(query: string): D1Statement;
};

type ReadingSessionRow = {
  user_id: number;
  page_id: string;
  round: number;
  round_json: string;
  responses_json: string | null;
  version: number;
  updated_at: string;
};

export type StoredReadingSession = {
  pageId: string;
  round: number;
  roundPayload: ReadingRoundPayload;
  submission: ReadingSubmission | null;
  version: number;
  updatedAt: string;
};

export type SaveReadingSessionInput = {
  userId: number;
  roundPayload: ReadingRoundPayload;
  submission: ReadingSubmission | null;
};

function fromRow(row: ReadingSessionRow): StoredReadingSession {
  const roundPayload = validateReadingRound(JSON.parse(row.round_json));
  let submission: ReadingSubmission | null = null;
  if (row.responses_json) {
    const parsed = JSON.parse(row.responses_json) as ReadingSubmission;
    const validated = validateReadingResponse(roundPayload, parsed);
    submission = {
      ...validated,
      round: roundPayload.round,
      version: Number.isSafeInteger(parsed.version) && parsed.version > 0 ? parsed.version : row.version,
      submittedAt: typeof parsed.submittedAt === 'string' && parsed.submittedAt.trim()
        ? parsed.submittedAt
        : row.updated_at,
    };
  }
  return {
    pageId: row.page_id,
    round: row.round,
    roundPayload,
    submission,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

export function createD1ReadingSessionStore(
  db: D1DatabaseLike,
  options: { now?: () => string } = {},
) {
  const get = async (userId: number, pageId: string): Promise<StoredReadingSession | null> => {
    if (!Number.isSafeInteger(userId) || userId <= 0 || !isCanonicalPageId(pageId)) {
      throw new Error('invalid_input');
    }
    const row = await db
      .prepare('SELECT user_id, page_id, round, round_json, responses_json, version, updated_at FROM reading_sessions WHERE user_id = ? AND page_id = ?')
      .bind(userId, pageId)
      .first<ReadingSessionRow>();
    return row ? fromRow(row) : null;
  };

  return {
    get,

    async save(input: SaveReadingSessionInput): Promise<StoredReadingSession> {
      if (!Number.isSafeInteger(input.userId) || input.userId <= 0) {
        throw new Error('invalid_input');
      }
      const roundPayload = validateReadingRound(input.roundPayload);
      const now = (options.now ?? (() => new Date().toISOString()))();
      let submission: ReadingSubmission | null = null;
      if (input.submission) {
        const validated = validateReadingResponse(roundPayload, input.submission);
        submission = {
          ...validated,
          round: roundPayload.round,
          version: Number.isSafeInteger(input.submission.version) && input.submission.version > 0
            ? input.submission.version
            : 1,
          submittedAt: typeof input.submission.submittedAt === 'string' && input.submission.submittedAt.trim()
            ? input.submission.submittedAt
            : now,
        };
      }

      const roundJson = JSON.stringify(roundPayload);
      const responsesJson = submission ? JSON.stringify(submission) : null;
      assertPayloadSizeWithinLimit({ roundPayload, submission });

      await db
        .prepare(
          'INSERT INTO reading_sessions (user_id, page_id, round, round_json, responses_json, version, updated_at) '
          + 'VALUES (?, ?, ?, ?, ?, ?, ?) '
          + 'ON CONFLICT(user_id, page_id) DO UPDATE SET '
          + 'round = excluded.round, round_json = excluded.round_json, responses_json = excluded.responses_json, '
          + 'version = reading_sessions.version + 1, updated_at = excluded.updated_at',
        )
        .bind(
          input.userId,
          roundPayload.pageId,
          roundPayload.round,
          roundJson,
          responsesJson,
          1,
          now,
        )
        .run();

      const saved = await get(input.userId, roundPayload.pageId);
      if (!saved) throw new Error('reading_session_save_failed');
      return saved;
    },
  };
}
