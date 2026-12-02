import type { EditActor } from './editContracts.ts';
import { isCanonicalPageId } from './editPageService.ts';
import {
  validateReadingResponse,
  validateReadingRound,
  type ReadingSubmission,
} from './readingSurface.ts';
import type {
  SaveReadingSessionInput,
  StoredReadingSession,
} from './d1ReadingSessionStore.ts';

type GetReadingSession = (userId: number, pageId: string) => Promise<StoredReadingSession | null>;
type SaveReadingSession = (input: SaveReadingSessionInput) => Promise<StoredReadingSession>;

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });

export async function handleGetReadingSessionRequest(
  actor: EditActor | null,
  pageId: unknown,
  getSession: GetReadingSession,
): Promise<Response> {
  if (!actor) return json({ error: 'authentication_required' }, 401);
  if (!isCanonicalPageId(pageId)) return json({ error: 'invalid_input' }, 400);
  const session = await getSession(actor.userId, pageId.trim());
  if (!session) return json({ error: 'not_found' }, 404);
  return json(session);
}

export async function handleSaveReadingSessionRequest(
  request: Request,
  actor: EditActor | null,
  pageId: unknown,
  saveSession: SaveReadingSession,
): Promise<Response> {
  if (!actor) return json({ error: 'authentication_required' }, 401);
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: 'cross_origin_request' }, 403);
  }
  if (!isCanonicalPageId(pageId)) return json({ error: 'invalid_input' }, 400);

  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new Error('invalid_input');
    }
    const record = body as Record<string, unknown>;
    const roundPayload = validateReadingRound(record.roundPayload);
    if (roundPayload.pageId !== pageId.trim()) {
      throw new Error('invalid_input');
    }

    let submission: ReadingSubmission | null = null;
    if (record.submission !== undefined && record.submission !== null) {
      const rawSub = record.submission as Record<string, unknown>;
      const validated = validateReadingResponse(roundPayload, rawSub);
      submission = {
        ...validated,
        round: roundPayload.round,
        version: typeof rawSub.version === 'number' && Number.isSafeInteger(rawSub.version) && rawSub.version > 0
          ? rawSub.version
          : 1,
        submittedAt: typeof rawSub.submittedAt === 'string' && rawSub.submittedAt.trim()
          ? rawSub.submittedAt
          : new Date().toISOString(),
      };
    }

    const saved = await saveSession({
      userId: actor.userId,
      roundPayload,
      submission,
    });
    return json(saved);
  } catch (error) {
    const code = error instanceof SyntaxError
      ? 'invalid_input'
      : error instanceof Error
        ? error.message
        : 'invalid_input';
    if (code === 'payload_too_large') return json({ error: code }, 413);
    if (code === 'invalid_input') return json({ error: code }, 400);
    throw error;
  }
}
