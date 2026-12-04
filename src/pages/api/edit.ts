import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleEditRequest, withEditLinks } from '../../lib/editHttp.ts';
import { createEditPageService } from '../../lib/editPageService.ts';
import { apiErrorResponse } from '../../lib/httpErrors.ts';
import { resolveSessionActor } from '../../lib/localDevMode.ts';
import { createWikiServerContext, type WikiServerEnv } from '../../lib/serverRepository.ts';
import { getSiteWiki } from '../../lib/siteWiki.ts';

export const POST: APIRoute = async ({ request }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  if (!actor) return handleEditRequest(request, null, async () => { throw new Error('unreachable'); });

  let context;
  try {
    context = await createWikiServerContext(env as WikiServerEnv, request, actor, import.meta.env.DEV);
  } catch (error) {
    // 例如 github_app_not_configured（503）或 installation token 遇到限流（429）。
    const response = apiErrorResponse(error);
    if (response) return response;
    throw error;
  }

  const service = createEditPageService({
    repository: context.repository,
    receipts: context.receipts,
    policy: { protectedPaths: ['policies/**'], largeEditThreshold: 50_000 },
    branchMode: context.branchMode,
  });
  const writeRef = context.contributorRef ?? undefined;
  const repositorySlug = context.repositorySlug ?? env.WIKI_REPO ?? 'local/dev';
  const wiki = context.branchMode === 'off' ? await getSiteWiki() : null;

  return handleEditRequest(request, actor, async (editActor, input) => {
    // off 模式沿用舊規則：只能改公開投影裡已存在的頁。contributor 模式改由個人分支判斷頁面是否存在（可新建 draft）。
    if (wiki && !await wiki.readPage(input.pageId)) throw new Error('page_not_found');
    if (writeRef) await context.repository.ensureBranch({ branch: writeRef, baseRef: context.publicRef });
    return withEditLinks(await service.edit(editActor, {
      ...input,
      ...(writeRef ? { ref: writeRef } : {}),
    }), input.pageId, request.url, repositorySlug);
  }, { writeRef });
};
