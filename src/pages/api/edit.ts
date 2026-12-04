import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { createD1ReceiptStore } from '../../lib/d1ReceiptStore.ts';
import { handleEditRequest, withEditLinks } from '../../lib/editHttp.ts';
import { createEditPageService } from '../../lib/editPageService.ts';
import { createGitHubAppAuth } from '../../lib/githubAppAuth.ts';
import { createGitHubRepository } from '../../lib/githubRepository.ts';
import { isLocalDevMode, resolveSessionActor } from '../../lib/localDevMode.ts';
import { getSiteWiki } from '../../lib/siteWiki.ts';
import { contributorBranchFor, getWikiPublicRef, getWikiRepositoryConfig, isContributorBranchMode, isLiveBranchMode } from '../../lib/wikiRepositoryConfig.ts';

export const POST: APIRoute = async ({ request }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  if (!actor) return handleEditRequest(request, null, async () => { throw new Error('unreachable'); });
  if (isLocalDevMode(env, import.meta.env.DEV)) {
    const wiki = await getSiteWiki();
    return handleEditRequest(request, actor, async (_editActor, input) => {
      if (!await wiki.readPage(input.pageId)) throw new Error('page_not_found');
      const res = await fetch(new URL('/__local-wiki-file', request.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageId: input.pageId, baseSha: input.baseSha, content: input.content }),
      });
      const body = await res.json() as { error?: string; revision?: string };
      if (!res.ok) throw new Error(body.error || 'local_write_failed');
      const revision = body.revision || 'local-dev';
      return withEditLinks({
        status: 'committed',
        pageId: input.pageId,
        revision,
      }, input.pageId, request.url, env.WIKI_REPO || 'local/dev');
    });
  }
  if (!env.GITHUB_APP_ID || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_PRIVATE_KEY) {
    return Response.json({ error: 'github_app_not_configured' }, { status: 503 });
  }
  let repositoryConfig;
  try {
    repositoryConfig = getWikiRepositoryConfig(env);
  } catch {
    return Response.json({ error: 'github_app_not_configured' }, { status: 503 });
  }

  const auth = createGitHubAppAuth({
    appId: env.GITHUB_APP_ID,
    clientId: env.GITHUB_CLIENT_ID,
    clientSecret: env.GITHUB_CLIENT_SECRET,
    privateKeyPem: env.GITHUB_PRIVATE_KEY,
    redirectUri: `${new URL(request.url).origin}/auth/callback`,
  });
  const installation = await auth.createInstallationToken(repositoryConfig.installationId, repositoryConfig.repositoryId);
  const repository = createGitHubRepository({ ...repositoryConfig, token: installation.token, fetcher: fetch });
  const contributorBranch = isContributorBranchMode(env) ? contributorBranchFor(actor.userId, 'wiki') : undefined;
  const writeRef = isLiveBranchMode(env) ? 'wiki-live' : contributorBranch;
  const publicRef = getWikiPublicRef(env);
  const service = createEditPageService({
    repository,
    receipts: createD1ReceiptStore(env.HATWIKI_STATE),
    policy: { protectedPaths: ['policies/**'], largeEditThreshold: 50_000 },
  });
  const wiki = await getSiteWiki();
  return handleEditRequest(request, actor, async (editActor, input) => {
    if (!await wiki.readPage(input.pageId)) throw new Error('page_not_found');
    if (contributorBranch) await repository.ensureBranch({ branch: contributorBranch, baseRef: publicRef });
    return withEditLinks(await service.edit(editActor, {
      ...input,
      ...(writeRef ? { ref: writeRef } : {}),
    }), input.pageId, request.url, `${repositoryConfig.owner}/${repositoryConfig.repo}`);
  });
};
