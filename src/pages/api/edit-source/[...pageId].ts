import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

import { handleEditSourceRequest } from '../../../lib/editSourceHttp.ts';
import { createGitHubAppAuth } from '../../../lib/githubAppAuth.ts';
import { createGitHubRepository } from '../../../lib/githubRepository.ts';
import { isLocalDevMode, resolveSessionActor } from '../../../lib/localDevMode.ts';
import { getSiteWiki } from '../../../lib/siteWiki.ts';
import { contributorBranchFor, getWikiPublicRef, getWikiRepositoryConfig, isContributorBranchMode, isLiveBranchMode } from '../../../lib/wikiRepositoryConfig.ts';

export const GET: APIRoute = async ({ request, params }) => {
  const actor = await resolveSessionActor(request, env, import.meta.env.DEV);
  if (!actor) return handleEditSourceRequest(null, params.pageId, async () => false, async () => null);
  if (isLocalDevMode(env, import.meta.env.DEV)) {
    const wiki = await getSiteWiki();
    return handleEditSourceRequest(
      actor,
      params.pageId,
      async (pageId) => Boolean(await wiki.readPage(pageId)),
      async (pageId) => {
        const res = await fetch(new URL(`/__local-wiki-file?pageId=${encodeURIComponent(pageId)}`, request.url));
        if (!res.ok) return null;
        const data = await res.json() as { baseSha: string; content: string };
        return { baseSha: data.baseSha, content: data.content };
      },
    );
  }
  if (!env.GITHUB_APP_ID || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_PRIVATE_KEY) {
    return Response.json({ error: 'github_app_not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  let repositoryConfig;
  try {
    repositoryConfig = getWikiRepositoryConfig(env);
  } catch {
    return Response.json({ error: 'github_app_not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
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
  const liveRef = isLiveBranchMode(env) ? 'wiki-live' : undefined;
  const publicRef = getWikiPublicRef(env);
  const readPage = contributorBranch
    ? async (pageId: string) => (await repository.readPage(pageId, contributorBranch)) ?? repository.readPage(pageId, publicRef)
    : liveRef
      ? async (pageId: string) => repository.readPage(pageId, liveRef)
      : repository.readPage;
  const wiki = await getSiteWiki();
  return handleEditSourceRequest(actor, params.pageId, async (pageId) => Boolean(await wiki.readPage(pageId)), readPage);
};
