import { withLocale, type Locale } from './i18n.ts';

/** 共編列的瀏覽器端與伺服器端共用邏輯；保持輕量，會打進 client bundle。 */
export type BranchViewName = 'public' | 'mine' | 'diff';

export function parseBranchView(value: string | null | undefined): BranchViewName {
  return value === 'mine' || value === 'diff' ? value : 'public';
}

const encodePageId = (pageId: string) => pageId.split('/').map(encodeURIComponent).join('/');

export function wikiViewHref(pageId: string, view: BranchViewName, locale: Locale): string {
  return withLocale(`/wiki/${encodePageId(pageId)}${view === 'public' ? '' : `?view=${view}`}`, locale);
}

export function editPageHref(pageId: string, locale: Locale): string {
  return withLocale(`/edit/${encodePageId(pageId)}`, locale);
}

export type WebMcpStatus = {
  supported: boolean;
  toolCount: number;
  reason?: 'model_context_unavailable' | 'registration_failed';
};

export function webMcpStatusText(status: WebMcpStatus, locale: Locale): string {
  const english = locale === 'en';
  if (!status.supported) {
    return english ? 'WebMCP off: this browser has no document.modelContext' : 'WebMCP 未啟用：此瀏覽器沒有 document.modelContext';
  }
  if (status.reason === 'registration_failed' && status.toolCount === 0) {
    return english ? 'WebMCP: tool registration failed' : 'WebMCP：工具註冊失敗';
  }
  return english ? `WebMCP: ${status.toolCount} tools` : `WebMCP：${status.toolCount} 個工具`;
}

export type BranchBarState = {
  aheadBy: number;
  behindBy: number;
  pullRequestUrl?: string;
};

/** 解析 `/api/branch/diff` 回應；只在分支領先時給 PR 連結，且只接受 github.com。 */
export function branchBarState(payload: unknown): BranchBarState | null {
  if (!payload || typeof payload !== 'object') return null;
  const { aheadBy, behindBy, pullRequestUrl } = payload as Record<string, unknown>;
  if (typeof aheadBy !== 'number' || typeof behindBy !== 'number') return null;
  const safeUrl = aheadBy > 0 && typeof pullRequestUrl === 'string' && pullRequestUrl.startsWith('https://github.com/')
    ? pullRequestUrl
    : undefined;
  return { aheadBy, behindBy, ...(safeUrl ? { pullRequestUrl: safeUrl } : {}) };
}

export function branchNotices(locale: Locale) {
  return locale === 'en'
    ? {
      publicWarning: 'Your contributor branch is publicly visible on GitHub. Do not write private material there.',
      syncAfterMerge: 'After a merge, sync main back into your branch on GitHub. Do not force-reset it: unmerged commits would be lost.',
      openPullRequest: 'Open a PR on GitHub',
    }
    : {
      publicWarning: '個人分支在 GitHub 上公開可見，請勿寫入私密資料。',
      syncAfterMerge: '合併後請在 GitHub 把 main 同步回個人分支；不要強制 reset，會洗掉尚未合併的提交。',
      openPullRequest: '前往 GitHub 開 PR',
    };
}
