import { t } from './i18n.ts';

export type EditUiLabels = {
  completed: string;
  unableToSubmit: string;
  status: Record<string, string>;
  error: Record<string, string>;
  unknownStatus: string;
  unknownError: string;
};

export type EditUiResult = {
  ok: boolean;
  status?: string;
  error?: string;
};

export type EditRequestState = {
  input: string;
  requestId: string;
};

export function editRequestForInput(
  input: string,
  previous: EditRequestState | undefined,
  createRequestId: () => string,
): EditRequestState {
  return previous?.input === input ? previous : { input, requestId: createRequestId() };
}

export function editResultMessage(result: EditUiResult, labels: EditUiLabels): string {
  if (result.ok) {
    return `${labels.completed}：${labels.status[result.status ?? ''] ?? labels.unknownStatus}`;
  }
  return `${labels.unableToSubmit}：${labels.error[result.error ?? ''] ?? labels.unknownError}`;
}

/** 分支寫入特有的錯誤碼。所有情況前端都保留稿件，不清空輸入。 */
export function branchEditErrorLabels(locale: 'zh-Hant' | 'en'): Record<string, string> {
  return locale === 'en'
    ? {
      edit_conflict: 'The page on your branch changed. Your text is kept here; load the latest version, compare, then submit again',
      recovery_head_advanced: 'Git already has an earlier commit and the branch moved on. Your text is kept; load the latest version and submit again',
      page_exists: 'A page already exists at this path. Edit that page instead',
      new_page_forbidden: 'New pages must be drafts under questions/, cases/, platforms/ or strategies/',
      non_public_page: 'The page needs type and title frontmatter and must not be private',
      invalid_path: 'Use lowercase letters, digits and hyphens for the path',
      status_must_be_draft: 'A new page must start with status: draft',
      github_rate_limited: 'GitHub is rate limiting. Your text is kept; try again later',
      main_write_forbidden: 'Writing to main is not allowed',
      write_ref_forbidden: 'You can only write to your own contributor branch',
      fork_required: t(locale, 'editErrorForkRequired'),
      page_not_found: 'The page does not exist on your branch. Sync main into your branch on GitHub first',
    }
    : {
      edit_conflict: '分支上的頁面已更新。稿件仍保留在本頁；請取得最新版本比對後再送出',
      recovery_head_advanced: '先前的提交已寫入 Git，且分支之後又前進了。稿件仍保留；請取得最新版本後重新送出',
      page_exists: '這個路徑已經有頁面，請改為編輯該頁',
      new_page_forbidden: '新頁只能是 questions/、cases/、platforms/、strategies/ 底下的草稿',
      non_public_page: '頁面需要 type 與 title frontmatter，且不可標為 private',
      invalid_path: '路徑只能用小寫英數與連字號',
      status_must_be_draft: '新頁必須以 status: draft 起始',
      github_rate_limited: 'GitHub 限流中。稿件仍保留在本頁，請稍後再試',
      main_write_forbidden: '不可直接寫入 main',
      write_ref_forbidden: '只能寫入自己的個人分支',
      fork_required: t(locale, 'editErrorForkRequired'),
      page_not_found: '個人分支上沒有這一頁；請先在 GitHub 把 main 同步回個人分支',
    };
}

/** 這些錯誤要先拿到最新 `baseSha` 才能重送。 */
export function needsLatestBase(error: string | undefined): boolean {
  return error === 'edit_conflict' || error === 'recovery_head_advanced';
}

export function editDiff(before: string, after: string): string {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1;

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  return [
    ...oldLines.slice(start, oldEnd).map((line) => `- ${line}`),
    ...newLines.slice(start, newEnd).map((line) => `+ ${line}`),
  ].join('\n');
}
