import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { createD1IngestionStore } from '../../../lib/d1IngestionStore.ts';
import { resolveSessionActor } from '../../../lib/localDevMode.ts';
import { handleGetIngestionRequest } from '../../../lib/sourceHttp.ts';

export const GET: APIRoute = async ({ request, params }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  return handleGetIngestionRequest(actor, params.taskId, createD1IngestionStore(env.HATWIKI_STATE).get);
};
