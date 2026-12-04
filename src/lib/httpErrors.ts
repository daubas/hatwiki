/**
 * 共用的可識別錯誤：服務層丟出，HTTP 層統一轉成 `{ error: code, ...details }` 與對應狀態碼。
 * 前端依 `error` 字串判斷，不靠訊息文字。
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown>;

  constructor(code: string, status: number, details: Record<string, unknown> = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** GitHub 回 429，或 403 且限流額度用盡。前端應保留稿件，等 `retryAfter` 秒後重試。 */
export class GitHubRateLimitError extends ApiError {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super('github_rate_limited', 429, { retryAfter });
    this.retryAfter = retryAfter;
  }
}

type HeaderSource = { get(name: string): string | null } | undefined;

const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_RETRY_AFTER_SECONDS = 3600;

function retryAfterSeconds(headers: HeaderSource, nowMs: number): number {
  const retryAfter = Number(headers?.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(Math.ceil(retryAfter), MAX_RETRY_AFTER_SECONDS);
  const reset = Number(headers?.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) {
    const seconds = Math.ceil(reset - nowMs / 1000);
    if (seconds > 0) return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
  }
  return DEFAULT_RETRY_AFTER_SECONDS;
}

/** 依 GitHub 文件：primary 限流是 403/429 + `x-ratelimit-remaining: 0`；secondary 限流是 403/429 + `retry-after`。 */
export function isGitHubRateLimited(status: number, headers: HeaderSource): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  return headers?.get('x-ratelimit-remaining') === '0' || headers?.get('retry-after') != null;
}

export function throwIfGitHubRateLimited(status: number, headers: HeaderSource, nowMs = Date.now()): void {
  if (isGitHubRateLimited(status, headers)) throw new GitHubRateLimitError(retryAfterSeconds(headers, nowMs));
}

export function apiErrorResponse(error: unknown): Response | null {
  if (!(error instanceof ApiError)) return null;
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (error instanceof GitHubRateLimitError) headers['Retry-After'] = String(error.retryAfter);
  return Response.json({ error: error.code, ...error.details }, { status: error.status, headers });
}
