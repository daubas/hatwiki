import type { EditActor } from './editContracts.ts';
import { readSessionCookie } from './sessionCookie.ts';

export const LOCAL_DEV_ACTOR: EditActor = {
  userId: 1,
  login: 'local-dev',
};

/** 本機模擬的公開版分支（對應正式環境 `WIKI_PUBLIC_REF`）。 */
export const LOCAL_DEV_PUBLIC_REF = 'main';

/**
 * 本機模擬的個人分支：與 `contributorWikiBranchFor(LOCAL_DEV_ACTOR.userId)` 相同，
 * 符合 `isContributorBranch`（取代舊的 `contrib/local-dev/wiki`）。
 */
export const LOCAL_DEV_BRANCH = 'contrib/u-1/wiki';

export type LocalDevEnv = {
  HATWIKI_LOCAL_DEV?: string;
  SESSION_SECRET?: string;
};

export function isLocalDevMode(env: Pick<LocalDevEnv, 'HATWIKI_LOCAL_DEV'>, isDev: boolean): boolean {
  return isDev === true && env.HATWIKI_LOCAL_DEV === '1';
}

export async function resolveSessionActor(
  request: Request,
  env: LocalDevEnv,
  isDev: boolean,
): Promise<EditActor | null> {
  if (env.SESSION_SECRET) {
    const actor = await readSessionCookie(env.SESSION_SECRET, request.headers.get('Cookie'));
    if (actor) return actor;
  }
  if (isLocalDevMode(env, isDev)) {
    return LOCAL_DEV_ACTOR;
  }
  return null;
}

export async function localContentSha(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
