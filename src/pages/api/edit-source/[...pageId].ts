import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { readBranchPage } from '../../../lib/branchApi.ts';
import { handleEditSourceRequest } from '../../../lib/editSourceHttp.ts';
import { apiErrorResponse } from '../../../lib/httpErrors.ts';
import { resolveSessionActor } from '../../../lib/localDevMode.ts';
import { createWikiServerContext, type WikiServerEnv } from '../../../lib/serverRepository.ts';
import { getSiteWiki } from '../../../lib/siteWiki.ts';

export const GET: APIRoute = async ({ request, params }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  if (!actor) return handleEditSourceRequest(null, params.pageId, async () => false, async () => null);

  try {
    const context = await createWikiServerContext(env as WikiServerEnv, request, actor, import.meta.env.DEV);
    if (context.branchMode === 'contributor') {
      // F4：與 /api/branch/page 同一份來源（個人分支優先、無分支退回 main），回傳 ref/commitSha/baseSha。
      return handleEditSourceRequest(actor, params.pageId, async () => true, async (pageId) => {
        const page = await readBranchPage(context, pageId, new URL(request.url).searchParams.get('ref'));
        return { sha: page.baseSha, content: page.content, ref: page.ref, commitSha: page.commitSha };
      });
    }
    const wiki = await getSiteWiki();
    return handleEditSourceRequest(actor, params.pageId, async (pageId) => Boolean(await wiki.readPage(pageId)), (pageId) => context.repository.readPage(pageId));
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    throw error;
  }
};
