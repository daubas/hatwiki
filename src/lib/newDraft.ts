import { isPublicMarkdown } from './collectionProjection.ts';
import { NEW_PAGE_BASE_SHA } from './editContracts.ts';
import { DRAFT_PAGE_DIRECTORIES, isDraftCreatablePageId } from './editPageService.ts';
import { frontmatterStatus } from './frontmatter.ts';

/** Q1：個人分支新建 `status: draft` 頁的前端規則；伺服器端 `editPageService` 仍是最後防線。 */
export { DRAFT_PAGE_DIRECTORIES, NEW_PAGE_BASE_SHA };

export type DraftDirectory = (typeof DRAFT_PAGE_DIRECTORIES)[number];

const PAGE_TYPES: Record<DraftDirectory, string> = {
  questions: 'Question',
  cases: 'Creator Case',
  platforms: 'Platform Guidance',
  strategies: 'Strategy Evidence',
};

export function newDraftPageId(directory: string, slug: string): string {
  return `${directory}/${slug.trim().replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '')}`;
}

export function newDraftTemplate(directory: DraftDirectory, title: string, today = new Date()): string {
  const name = title.trim() || '未命名草稿';
  const staleAfter = new Date(today.getTime() + 90 * 86_400_000).toISOString().slice(0, 10);
  return [
    '---',
    `type: ${PAGE_TYPES[directory]}`,
    `title: ${JSON.stringify(name)}`,
    'status: draft',
    `stale_after: "${staleAfter}"`,
    '---',
    '',
    `# ${name}`,
    '',
    '## 目前結論與適用條件',
    '',
    '## 支持證據',
    '',
    '## 目前證據還沒證明什麼（Open Gaps）',
    '',
    '## 演進與取代紀錄',
    '',
  ].join('\n');
}

export type NewDraftProblem = 'invalid_path' | 'non_public_page' | 'status_must_be_draft';

export function newDraftProblem(pageId: string, content: string): NewDraftProblem | null {
  if (!isDraftCreatablePageId(pageId)) return 'invalid_path';
  if (!isPublicMarkdown(pageId, content)) return 'non_public_page';
  if (frontmatterStatus(content) !== 'draft') return 'status_must_be_draft';
  return null;
}
