import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { resolveSessionActor } from '../../lib/localDevMode.ts';

export const GET: APIRoute = async ({ request }) => Response.json({
  actor: await resolveSessionActor(request, env, import.meta.env.DEV),
}, { headers: { 'Cache-Control': 'no-store' } });
