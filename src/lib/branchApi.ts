import { isPublicMarkdown, isPublicPagePath } from './collectionProjection.ts';
import type { BranchComparisonFile, BranchRepository, EditActor } from './editContracts.ts';
import { isCanonicalPageId } from './editPageService.ts';
import { parseMarkdownFrontmatter, wikiPageMetadata, type WikiPageMetadata } from './frontmatter.ts';
import { ApiError, apiErrorResponse } from './httpErrors.ts';

/**
 * F4：分支讀取與 Diff 契約。
 * 每次讀取先把 ref 解析成單一 commit，再從該 commit 讀正文與中繼資料，
 * 所以 `content`、`status`、`citations` 與 `baseSha` 永遠來自同一個版本。
 */
export type BranchContext = {
  repository: BranchRepository;
  /** 公開正式版（通常是 `main`）。 */
  publicRef: string;
  /** 登入者本人的 `contrib/u-<userId>/wiki`；off 模式為 null。 */
  contributorRef: string | null;
  /** `owner/repo`，用來產生「前往 GitHub 開 PR」連結；本機模擬可省略。 */
  repositorySlug?: string;
};

export type BranchView = 'main' | 'mine';

export type ResolvedView = {
  requestedRef: string;
  ref: string;
  fallbackRef?: string;
};

export type BranchPageRead = WikiPageMetadata & {
  pageId: string;
  requestedRef: string;
  ref: string;
  commitSha: string;
  baseSha: string;
  content: string;
  markdown: string;
  contributorRef: string | null;
  contributorBranchExists: boolean;
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** 只准讀公開版或登入者本人的個人分支；其他 ref（含別人的分支）一律 403。 */
export function resolveBranchView(context: BranchContext, requested: string | null | undefined): ResolvedView {
  const value = requested?.trim() || 'mine';
  if (value === 'main' || value === context.publicRef) return { requestedRef: context.publicRef, ref: context.publicRef };
  if (value === 'mine' || (context.contributorRef !== null && value === context.contributorRef)) {
    if (!context.contributorRef) return { requestedRef: context.publicRef, ref: context.publicRef };
    // 個人分支還沒建立時退回公開版（回應的 `ref` 會標明實際來源）。
    return { requestedRef: context.contributorRef, ref: context.contributorRef, fallbackRef: context.publicRef };
  }
  throw new ApiError('ref_forbidden', 403, {
    ref: value,
    allowedRefs: [context.publicRef, ...(context.contributorRef ? [context.contributorRef] : [])],
  });
}

async function resolveViewCommit(context: BranchContext, view: ResolvedView): Promise<{ ref: string; commitSha: string; contributorBranchExists: boolean }> {
  const { repository } = context;
  const primary = await repository.resolveRef(view.ref);
  const contributorBranchExists = view.ref === context.contributorRef
    ? Boolean(primary)
    : context.contributorRef ? Boolean(await repository.resolveRef(context.contributorRef)) : false;
  if (primary) return { ref: view.ref, commitSha: primary, contributorBranchExists };
  if (view.fallbackRef) {
    const fallback = await repository.resolveRef(view.fallbackRef);
    if (fallback) return { ref: view.fallbackRef, commitSha: fallback, contributorBranchExists };
  }
  throw new ApiError('ref_not_found', 404, { ref: view.ref });
}

export async function readBranchPage(context: BranchContext, pageId: unknown, requested: string | null | undefined): Promise<BranchPageRead> {
  if (!isCanonicalPageId(pageId)) throw new ApiError('invalid_input', 400, { field: 'pageId' });
  const view = resolveBranchView(context, requested);
  const { ref, commitSha, contributorBranchExists } = await resolveViewCommit(context, view);
  const file = await context.repository.readPage(pageId, commitSha);
  // 不在公開投影規則內（private、raw/、schema、log…）的檔案即使存在也視為不存在。
  if (!file || !isPublicMarkdown(pageId, file.content)) {
    throw new ApiError('page_not_found', 404, { pageId, ref, commitSha });
  }
  const parsed = parseMarkdownFrontmatter(file.content);
  return {
    pageId,
    requestedRef: view.requestedRef,
    ref,
    commitSha,
    baseSha: file.sha,
    content: file.content,
    markdown: parsed.body,
    ...wikiPageMetadata(parsed.data),
    contributorRef: context.contributorRef,
    contributorBranchExists,
  };
}

export type BranchDiffFile = BranchComparisonFile & { pageId: string | null };

export type BranchDiffSide = {
  ref: string;
  commitSha: string | null;
  exists: boolean;
};

export type BranchDiffPageSide = {
  commitSha: string | null;
  exists: boolean;
  baseSha?: string;
  content?: string;
  status?: string;
};

export type BranchDiff = {
  base: BranchDiffSide;
  head: BranchDiffSide;
  mergeBaseSha: string | null;
  aheadBy: number;
  behindBy: number;
  files: BranchDiffFile[];
  pullRequestUrl?: string;
  page?: { pageId: string; base: BranchDiffPageSide; head: BranchDiffPageSide };
};

function pageIdForPath(path: string): string | null {
  if (!/\.md$/i.test(path)) return null;
  const pageId = path.replace(/\.md$/i, '');
  return isCanonicalPageId(pageId) && isPublicPagePath(pageId) ? pageId : null;
}

async function readDiffSide(context: BranchContext, pageId: string, commitSha: string | null): Promise<BranchDiffPageSide> {
  if (!commitSha) return { commitSha, exists: false };
  const file = await context.repository.readPage(pageId, commitSha);
  if (!file || !isPublicMarkdown(pageId, file.content)) return { commitSha, exists: false };
  const status = wikiPageMetadata(parseMarkdownFrontmatter(file.content).data).status;
  return { commitSha, exists: true, baseSha: file.sha, content: file.content, ...(status ? { status } : {}) };
}

/**
 * `main` vs. `contrib/u-<userId>/wiki`：檔案清單採 GitHub PR 語義（merge-base…head），
 * 指定 `pageId` 時另外回傳 merge-base 與分支 head 兩邊固定 commit 的全文，前端自行算逐行 Diff。
 */
export async function readBranchDiff(context: BranchContext, pageId?: string | null): Promise<BranchDiff> {
  if (!context.contributorRef) throw new ApiError('contributor_mode_disabled', 404);
  if (pageId !== undefined && pageId !== null && !isCanonicalPageId(pageId)) throw new ApiError('invalid_input', 400, { field: 'pageId' });
  const { repository, publicRef, contributorRef } = context;
  const baseCommit = await repository.resolveRef(publicRef);
  if (!baseCommit) throw new ApiError('ref_not_found', 404, { ref: publicRef });
  const headCommit = await repository.resolveRef(contributorRef);
  const base: BranchDiffSide = { ref: publicRef, commitSha: baseCommit, exists: true };
  const head: BranchDiffSide = { ref: contributorRef, commitSha: headCommit, exists: Boolean(headCommit) };

  if (!headCommit) {
    const diff: BranchDiff = { base, head, mergeBaseSha: null, aheadBy: 0, behindBy: 0, files: [] };
    if (pageId) diff.page = { pageId, base: await readDiffSide(context, pageId, baseCommit), head: { commitSha: null, exists: false } };
    return diff;
  }

  const comparison = await repository.compare(baseCommit, headCommit);
  const files = comparison.files
    .map((file) => ({ ...file, pageId: pageIdForPath(file.path) }))
    // 只列 wiki 公開投影規則內的 Markdown；`candidates/`、raw/ 之類一律不列。
    .filter((file) => file.pageId !== null || (file.previousPath ? pageIdForPath(file.previousPath) !== null : false));
  const diff: BranchDiff = {
    base,
    head,
    mergeBaseSha: comparison.mergeBaseSha,
    aheadBy: comparison.aheadBy,
    behindBy: comparison.behindBy,
    files,
  };
  if (comparison.aheadBy > 0 && context.repositorySlug) {
    diff.pullRequestUrl = `https://github.com/${context.repositorySlug}/compare/${encodeURIComponent(publicRef)}...${contributorRef.split('/').map(encodeURIComponent).join('/')}?expand=1`;
  }
  if (pageId) {
    const baseSide = comparison.mergeBaseSha ?? baseCommit;
    diff.page = {
      pageId,
      base: await readDiffSide(context, pageId, baseSide),
      head: await readDiffSide(context, pageId, headCommit),
    };
  }
  return diff;
}

async function respond(run: () => Promise<unknown>): Promise<Response> {
  try {
    return json(await run());
  } catch (error) {
    const response = apiErrorResponse(error);
    if (response) return response;
    throw error;
  }
}

/** `GET /api/branch/page/<pageId>?ref=main|mine|contrib/u-<userId>/wiki` */
export async function handleBranchPageRequest(actor: EditActor | null, context: () => Promise<BranchContext>, pageId: unknown, requestUrl: string): Promise<Response> {
  if (!actor) return json({ error: 'authentication_required' }, 401);
  if (!isCanonicalPageId(pageId)) return json({ error: 'invalid_input', field: 'pageId' }, 400);
  const requested = new URL(requestUrl).searchParams.get('ref');
  return respond(async () => readBranchPage(await context(), pageId, requested));
}

/** `GET /api/branch/diff[?pageId=<pageId>]` */
export async function handleBranchDiffRequest(actor: EditActor | null, context: () => Promise<BranchContext>, requestUrl: string): Promise<Response> {
  if (!actor) return json({ error: 'authentication_required' }, 401);
  const pageId = new URL(requestUrl).searchParams.get('pageId');
  return respond(async () => readBranchDiff(await context(), pageId));
}
