import type { BranchContext } from './branchApi.ts';
import { createD1ReceiptStore, createMemoryReceiptStore } from './d1ReceiptStore.ts';
import type { BranchRepository, EditActor, EditReceiptStore } from './editContracts.ts';
import { createGitHubAppAuth } from './githubAppAuth.ts';
import { createGitHubRepository } from './githubRepository.ts';
import { ApiError } from './httpErrors.ts';
import { createLocalGitClient, LOCAL_WIKI_GIT_PATH } from './localGitClient.ts';
import { isLocalDevMode, LOCAL_DEV_PUBLIC_REF, type LocalDevEnv } from './localDevMode.ts';
import { contributorWikiBranchFor, getWikiRepositoryConfig, type WikiBranchMode, type WikiRepositoryEnv } from './wikiRepositoryConfig.ts';

export type WikiServerEnv = WikiRepositoryEnv & LocalDevEnv & {
  GITHUB_APP_ID?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_PRIVATE_KEY?: string;
  HATWIKI_STATE?: unknown;
};

export type WikiServerContext = BranchContext & {
  mode: 'local' | 'github';
  branchMode: WikiBranchMode;
  repository: BranchRepository;
  receipts: EditReceiptStore;
  prepareContributorBranch?: () => Promise<void>;
};

// 本機模擬只活在 dev server 的單一 isolate 內，不碰 D1。
const localReceipts = createMemoryReceiptStore();

/**
 * 建立 API route 共用的儲存庫情境：本機模式走 `/__local-wiki-git`（git 分支模擬），
 * 正式環境走 GitHub App installation token（快取重用）。
 */
export async function createWikiServerContext(env: WikiServerEnv, request: Request, actor: EditActor, isDev: boolean): Promise<WikiServerContext> {
  if (isLocalDevMode(env, isDev)) {
    const repository = createLocalGitClient(new URL(LOCAL_WIKI_GIT_PATH, request.url).toString());
    const contributorRef = contributorWikiBranchFor(actor.userId);
    return {
      mode: 'local',
      branchMode: 'contributor',
      repository,
      publicRef: LOCAL_DEV_PUBLIC_REF,
      contributorRef,
      receipts: localReceipts,
      prepareContributorBranch: async () => {
        await repository.ensureBranch({ branch: contributorRef, baseRef: LOCAL_DEV_PUBLIC_REF });
      },
    };
  }

  if (!env.GITHUB_APP_ID || !env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.GITHUB_PRIVATE_KEY || !env.HATWIKI_STATE) {
    throw new ApiError('github_app_not_configured', 503);
  }
  let config: ReturnType<typeof getWikiRepositoryConfig>;
  try {
    config = getWikiRepositoryConfig(env);
  } catch {
    throw new ApiError('github_app_not_configured', 503);
  }

  const auth = createGitHubAppAuth({
    appId: env.GITHUB_APP_ID,
    clientId: env.GITHUB_CLIENT_ID,
    clientSecret: env.GITHUB_CLIENT_SECRET,
    privateKeyPem: env.GITHUB_PRIVATE_KEY,
    redirectUri: `${new URL(request.url).origin}/auth/callback`,
  });
  const installation = await auth.createInstallationToken(config.installationId, config.repositoryId);
  const contributorMode = config.branchMode === 'contributor';
  const repository = createGitHubRepository({ ...config, token: installation.token, fetcher: fetch, contributorWritesOnly: contributorMode });
  const contributorRef = contributorMode ? contributorWikiBranchFor(actor.userId) : null;
  return {
    mode: 'github',
    branchMode: config.branchMode,
    repository,
    publicRef: config.publicRef,
    contributorRef,
    ...(contributorRef ? {
      prepareContributorBranch: async () => {
        await repository.assertCollaboratorWrite(actor);
        await repository.ensureBranch({ branch: contributorRef, baseRef: config.publicRef });
      },
    } : {}),
    repositorySlug: `${config.owner}/${config.repo}`,
    receipts: createD1ReceiptStore(env.HATWIKI_STATE as Parameters<typeof createD1ReceiptStore>[0]),
  };
}
