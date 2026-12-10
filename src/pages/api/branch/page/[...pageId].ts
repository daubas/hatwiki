import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleBranchPageRequest } from '../../../../lib/branchApi.ts';
import { resolveSessionActor } from '../../../../lib/localDevMode.ts';
import { createWikiServerContext, type WikiServerEnv } from '../../../../lib/serverRepository.ts';

/** `GET /api/branch/page/<pageId>?ref=main|mine|contrib/u-<userId>/wiki`：從單一固定 commit 讀正文、中繼資料與 baseSha。 */
export const GET: APIRoute = async ({ request, params }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  return handleBranchPageRequest(
    actor,
    () => createWikiServerContext(env as WikiServerEnv, request, actor!, import.meta.env.DEV),
    params.pageId,
    request.url,
  );
};
