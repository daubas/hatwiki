import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleBranchDiffRequest } from '../../../lib/branchApi.ts';
import { resolveSessionActor } from '../../../lib/localDevMode.ts';
import { createWikiServerContext, type WikiServerEnv } from '../../../lib/serverRepository.ts';

/** `GET /api/branch/diff[?pageId=<pageId>]`：`main` vs. 登入者本人 `contrib/u-<userId>/wiki` 的檔案清單與逐檔全文。 */
export const GET: APIRoute = async ({ request }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  return handleBranchDiffRequest(
    actor,
    () => createWikiServerContext(env as WikiServerEnv, request, actor!, import.meta.env.DEV),
    request.url,
  );
};
