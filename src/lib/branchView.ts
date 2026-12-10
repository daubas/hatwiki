import { readBranchDiff, readBranchPage, type BranchContext, type BranchDiff } from './branchApi.ts';
import type { PublicPage, PublicSnapshot } from './contracts.ts';
import { editDiff } from './editUi.ts';
import { parseMarkdownFrontmatter, wikiPageMetadata, type WikiCitation, type WikiPageMetadata } from './frontmatter.ts';
import { ApiError } from './httpErrors.ts';
import { isLocalDevMode } from './localDevMode.ts';
import { isContributorBranchMode } from './wikiRepositoryConfig.ts';

/** 頁面伺服器端渲染用：與 `/api/branch/page`、`/api/branch/diff` 走同一組讀取函式（F4）。 */
export function isBranchWorkspaceEnabled(
  env: { WIKI_BRANCH_MODE?: string; HATWIKI_LOCAL_DEV?: string },
  isDev: boolean,
): boolean {
  return isLocalDevMode(env, isDev) || isContributorBranchMode(env);
}

export type ViewedPage = {
  pageId: string;
  title: string;
  markdown: string;
  description?: string;
  resource?: string;
  status?: string;
  staleAfter?: string;
  citations?: WikiCitation[];
  ref: string;
  commitSha: string;
  baseSha?: string;
};

export type LoadedBranchView =
  | { kind: 'mine'; page: ViewedPage; contributorBranchExists: boolean }
  | { kind: 'diff'; page: ViewedPage | null; diff: BranchDiff; lines: string }
  | { kind: 'missing' }
  | { kind: 'error'; code: string; status: number };

function viewedPage(pageId: string, markdown: string, metadata: WikiPageMetadata, source: { ref: string; commitSha: string; baseSha?: string }): ViewedPage {
  return {
    pageId,
    title: metadata.title ?? pageId,
    markdown,
    ...(metadata.description ? { description: metadata.description } : {}),
    ...(metadata.resource ? { resource: metadata.resource } : {}),
    ...(metadata.status ? { status: metadata.status } : {}),
    ...(metadata.staleAfter ? { staleAfter: metadata.staleAfter } : {}),
    ...(metadata.citations ? { citations: metadata.citations } : {}),
    ref: source.ref,
    commitSha: source.commitSha,
    ...(source.baseSha ? { baseSha: source.baseSha } : {}),
  };
}

const prefixed = (content: string, sign: '+' | '-') => content.replace(/\n$/, '').split('\n').map((line) => `${sign} ${line}`).join('\n');

export async function loadBranchView(context: BranchContext, pageId: string, view: 'mine' | 'diff'): Promise<LoadedBranchView> {
  try {
    if (view === 'mine') {
      const page = await readBranchPage(context, pageId, 'mine');
      return {
        kind: 'mine',
        page: viewedPage(pageId, page.markdown, page, page),
        contributorBranchExists: page.contributorBranchExists,
      };
    }

    const diff = await readBranchDiff(context, pageId);
    // 個人分支還沒建立：沒有任何差異，不能把公開版畫成「整頁刪除」。
    if (!diff.head.exists) return { kind: 'diff', page: null, diff, lines: '' };
    const base = diff.page!.base;
    const head = diff.page!.head;
    if (!base.exists && !head.exists) return { kind: 'missing' };
    let page: ViewedPage | null = null;
    if (head.exists) {
      const parsed = parseMarkdownFrontmatter(head.content!);
      page = viewedPage(pageId, parsed.body, wikiPageMetadata(parsed.data), {
        ref: diff.head.ref,
        commitSha: head.commitSha!,
        baseSha: head.baseSha,
      });
    }
    const lines = !base.exists ? prefixed(head.content!, '+')
      : !head.exists ? prefixed(base.content!, '-')
        : editDiff(base.content!, head.content!);
    return { kind: 'diff', page, diff, lines };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.code === 'page_not_found') return { kind: 'missing' };
    return { kind: 'error', code: error.code, status: error.status };
  }
}

/** 把分支版本疊到公開快照上，讓正文、連結、局部關聯圖都以「目前檢視的版本」計算。 */
export function overlayBranchPage(snapshot: PublicSnapshot, page: ViewedPage): PublicSnapshot {
  const overlay: PublicPage = {
    pageId: page.pageId,
    title: page.title,
    markdown: page.markdown,
    ...(page.description ? { description: page.description } : {}),
    ...(page.resource ? { resource: page.resource } : {}),
    ...(page.status ? { status: page.status } : {}),
    ...(page.staleAfter ? { staleAfter: page.staleAfter } : {}),
    ...(page.citations ? { citations: page.citations } : {}),
  };
  const exists = snapshot.pages.some((candidate) => candidate.pageId === page.pageId);
  return {
    revision: snapshot.revision,
    pages: exists
      ? snapshot.pages.map((candidate) => candidate.pageId === page.pageId ? overlay : candidate)
      : [...snapshot.pages, overlay],
  };
}
