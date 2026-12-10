/**
 * Q5／F9：全站草稿開關偏好。伺服器端渲染與瀏覽器端共用，不得 import 任何執行環境專屬模組。
 * 優先序：URL `?drafts=1|0`（只覆寫當次檢視）> Cookie > 部署預設（`WIKI_SHOW_DRAFTS`）> 只顯示 stable。
 */
export const DRAFTS_COOKIE = 'hatwiki_drafts';
export const DRAFTS_STORAGE_KEY = 'hatwiki:drafts';

const MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export type DraftsSource = 'url' | 'cookie' | 'default';

export type DraftsPreference = { includeDrafts: boolean; source: DraftsSource };

export function parseDraftsFlag(value: string | null | undefined): boolean | undefined {
  const normalized = value?.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  return undefined;
}

/** 接受 `Cookie` 請求標頭或 `document.cookie`。 */
export function readDraftsCookie(header: string | null | undefined): boolean | undefined {
  const pair = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${DRAFTS_COOKIE}=`));
  return parseDraftsFlag(pair?.slice(DRAFTS_COOKIE.length + 1));
}

export function draftsCookie(includeDrafts: boolean, secure: boolean): string {
  return `${DRAFTS_COOKIE}=${includeDrafts ? '1' : '0'}; Path=/; Max-Age=${MAX_AGE_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function resolveDraftsPreference(input: {
  url: URL | string;
  cookie?: string | null;
  /** `env.WIKI_SHOW_DRAFTS`；只有 `1` 代表部署預設顯示草稿。 */
  deploymentDefault?: string;
}): DraftsPreference {
  const fromUrl = parseDraftsFlag(new URL(input.url).searchParams.get('drafts'));
  if (fromUrl !== undefined) return { includeDrafts: fromUrl, source: 'url' };
  const fromCookie = readDraftsCookie(input.cookie);
  if (fromCookie !== undefined) return { includeDrafts: fromCookie, source: 'cookie' };
  return { includeDrafts: input.deploymentDefault === '1', source: 'default' };
}

/**
 * Cookie 與 localStorage 的對帳：Cookie 讓伺服器能直接渲染正確版本，localStorage 是 Cookie 遺失時的備份。
 * `writeCookie`／`writeStorage` 是要寫入的值；`reload` 代表目前畫面與備份偏好不一致。
 */
export function reconcileDraftsPreference(rendered: DraftsPreference, stored: string | null | undefined): {
  writeCookie?: boolean;
  writeStorage?: boolean;
  reload: boolean;
} {
  if (rendered.source === 'url') return { reload: false };
  if (rendered.source === 'cookie') return { writeStorage: rendered.includeDrafts, reload: false };
  const backup = parseDraftsFlag(stored);
  if (backup === undefined) return { reload: false };
  return { writeCookie: backup, reload: backup !== rendered.includeDrafts };
}
