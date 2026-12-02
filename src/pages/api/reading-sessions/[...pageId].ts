import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { createD1ReadingSessionStore } from '../../../lib/d1ReadingSessionStore.ts';
import { resolveSessionActor } from '../../../lib/localDevMode.ts';
import {
  handleGetReadingSessionRequest,
  handleSaveReadingSessionRequest,
} from '../../../lib/readingSessionHttp.ts';

const actorFor = (request: Request) => resolveSessionActor(request, env, import.meta.env.DEV);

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
