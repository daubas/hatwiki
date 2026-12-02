import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { createD1ReadingSessionStore } from '../../../lib/d1ReadingSessionStore.ts';
import {
  handleGetReadingSessionRequest,
  handleSaveReadingSessionRequest,
} from '../../../lib/readingSessionHttp.ts';
import { readSessionCookie } from '../../../lib/sessionCookie.ts';

const actorFor = (request: Request) =>
  env.SESSION_SECRET
    ? readSessionCookie(env.SESSION_SECRET, request.headers.get('Cookie'))
    : Promise.resolve(null);

export const GET: APIRoute = async ({ request, params }) => {
  const actor = await actorFor(request);
  return handleGetReadingSessionRequest(
    actor,
    params.pageId,
    createD1ReadingSessionStore(env.HATWIKI_STATE).get,
  );
};

export const PUT: APIRoute = async ({ request, params }) => {
  const actor = await actorFor(request);
  return handleSaveReadingSessionRequest(
    request,
    actor,
    params.pageId,
    createD1ReadingSessionStore(env.HATWIKI_STATE).save,
  );
};
