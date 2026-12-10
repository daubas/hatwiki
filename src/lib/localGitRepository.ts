/**
 * F11：本機 git 分支模擬（只在 Node／astro dev server 使用，Worker 端不可 import）。
 *
 * - 讀取：`main`（公開版）或 `contrib/u-<n>/wiki`，一律先解析成固定 commit 再讀 blob。
 * - 寫入：只准 `contrib/u-<n>/wiki`，用暫存 index + `commit-tree` + `update-ref`（compare-and-swap）提交，
 *   完全不動任何工作樹，也不動 `main`。
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { StalePageError, type BranchComparison, type BranchComparisonFile, type BranchRepository, type RepositoryPage } from './editContracts.ts';
import { isCanonicalPageId } from './editPageService.ts';
import { isContributorWikiBranch, isSafeBranch } from './wikiRepositoryConfig.ts';

export type LocalGitRepositoryOptions = {
  /** wiki 內容根目錄（可以是 git repo 的子目錄）。 */
  wikiDir: string;
  publicRef?: string;
};

type GitResult = { code: number; stdout: Buffer; stderr: string };

const LOCAL_IDENTITY = {
  GIT_AUTHOR_NAME: 'HatWiki Local Dev',
  GIT_AUTHOR_EMAIL: 'local-dev@hatwiki.invalid',
  GIT_COMMITTER_NAME: 'HatWiki Local Dev',
  GIT_COMMITTER_EMAIL: 'local-dev@hatwiki.invalid',
};

function runGit(cwd: string, args: string[], options: { input?: string; env?: Record<string, string> } = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString('utf8') }));
    child.stdin.end(options.input ?? '');
  });
}

async function gitText(cwd: string, args: string[], options: { input?: string; env?: Record<string, string> } = {}): Promise<string> {
  const result = await runGit(cwd, args, options);
  if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout.toString('utf8');
}

function isCommitSha(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{40,64}$/i.test(value);
}

const STATUS_MAP: Record<string, BranchComparisonFile['status']> = { A: 'added', M: 'modified', D: 'removed', T: 'changed' };

export async function createLocalGitRepository(options: LocalGitRepositoryOptions): Promise<BranchRepository> {
  const publicRef = options.publicRef ?? 'main';
  if (!isSafeBranch(publicRef) || publicRef.startsWith('contrib/')) throw new Error('Invalid local public ref');
  const probe = await runGit(options.wikiDir, ['rev-parse', '--show-toplevel', '--show-prefix']);
  if (probe.code !== 0) throw new Error('local_git_unavailable');
  const [repoRoot, prefix = ''] = probe.stdout.toString('utf8').split('\n');
  const git = (args: string[], extra?: { input?: string; env?: Record<string, string> }) => gitText(repoRoot, args, extra);

  const filePath = (pageId: string): string => {
    if (!isCanonicalPageId(pageId)) throw new Error('invalid_input');
    return `${prefix}${pageId}.md`;
  };

  const isReadableRef = (ref: string) => ref === publicRef || isContributorWikiBranch(ref) || isCommitSha(ref);

  const resolveRef = async (ref: string): Promise<string | null> => {
    if (typeof ref !== 'string' || !isReadableRef(ref)) throw new Error('ref_forbidden');
    const target = isCommitSha(ref) ? `${ref}^{commit}` : `refs/heads/${ref}^{commit}`;
    const result = await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', target]);
    return result.code === 0 ? result.stdout.toString('utf8').trim() : null;
  };

  const blobAt = async (commit: string, relativePath: string): Promise<string | null> => {
    const output = await git(['ls-tree', '-z', commit, '--', relativePath]);
    const entry = output.split('\0').find((line) => line.endsWith(`\t${relativePath}`));
    const match = entry ? /^\d+ blob ([a-f\d]+)\t/.exec(entry) : null;
    return match ? match[1] : null;
  };

  const assertNotCheckedOut = async (branch: string) => {
    const worktrees = await git(['worktree', 'list', '--porcelain']);
    if (worktrees.split('\n').includes(`branch refs/heads/${branch}`)) throw new Error('local_branch_checked_out');
  };

  const assertWritableBranch = (ref: unknown): string => {
    if (!isContributorWikiBranch(ref)) throw new Error('write_ref_forbidden');
    return ref;
  };

  return {
    resolveRef,

    async readPage(pageId: string, ref?: string): Promise<RepositoryPage | null> {
      const commit = await resolveRef(ref ?? publicRef);
      if (!commit) return null;
      const sha = await blobAt(commit, filePath(pageId));
      if (!sha) return null;
      const content = (await runGit(repoRoot, ['cat-file', 'blob', sha])).stdout.toString('utf8');
      return { sha, content };
    },

    async findRequestRevision(pageId: string, requestId: string, identity?: { actorUserId: number }, ref?: string) {
      const commit = await resolveRef(ref ?? publicRef);
      if (!commit) return null;
      const log = await git(['log', '-n', '100', '--format=%H%x00%B%x1e', commit, '--', filePath(pageId)]);
      const trailers = [`HatWiki-Request-ID: ${requestId}`, ...(identity ? [`HatWiki-User-ID: ${identity.actorUserId}`] : [])];
      for (const entry of log.split('\x1e')) {
        const [sha, message = ''] = entry.replace(/^\n+/, '').split('\0');
        if (isCommitSha(sha) && trailers.every((trailer) => message.split(/\r?\n/).includes(trailer))) {
          return { kind: 'page' as const, revision: sha };
        }
      }
      return null;
    },

    async commitPage(input: { pageId: string; baseSha?: string; content: string; message: string; ref?: string }) {
      const branch = assertWritableBranch(input.ref);
      await assertNotCheckedOut(branch);
      const relativePath = filePath(input.pageId);
      const head = await resolveRef(branch);
      if (!head) throw new Error('branch_not_found');
      const current = await blobAt(head, relativePath);
      if (input.baseSha === undefined ? current !== null : current !== input.baseSha) throw new StalePageError();

      const blob = (await git(['hash-object', '-w', '--stdin'], { input: input.content })).trim();
      const tempDir = await mkdtemp(path.join(os.tmpdir(), 'hatwiki-local-git-'));
      try {
        const env = { GIT_INDEX_FILE: path.join(tempDir, 'index') };
        await git(['read-tree', head], { env });
        await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${relativePath}`], { env });
        const tree = (await git(['write-tree'], { env })).trim();
        const commit = (await git(['commit-tree', '--no-gpg-sign', tree, '-p', head, '-F', '-'], { input: input.message, env: LOCAL_IDENTITY })).trim();
        const swap = await runGit(repoRoot, ['update-ref', '-m', 'hatwiki local edit', `refs/heads/${branch}`, commit, head]);
        if (swap.code !== 0) throw new StalePageError();
        return { revision: commit };
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },

    async saveCandidate() {
      // F8：本機模擬與 contributor 模式一致，不寫 `candidates/`。
      throw new Error('candidates_disabled');
    },

    async ensureBranch({ branch, baseRef }: { branch: string; baseRef?: string }) {
      assertWritableBranch(branch);
      const existing = await resolveRef(branch);
      if (existing) return { branch, sha: existing, created: false };
      const base = await resolveRef(baseRef ?? publicRef);
      if (!base) throw new Error('base_ref_not_found');
      const created = await runGit(repoRoot, ['update-ref', '-m', 'hatwiki local branch', `refs/heads/${branch}`, base, '']);
      if (created.code === 0) return { branch, sha: base, created: true };
      const raced = await resolveRef(branch);
      if (raced) return { branch, sha: raced, created: false };
      throw new Error('branch_creation_conflict');
    },

    async compare(baseCommit: string, headCommit: string): Promise<BranchComparison> {
      if (!isCommitSha(baseCommit) || !isCommitSha(headCommit)) throw new Error('invalid_input');
      const mergeBase = await runGit(repoRoot, ['merge-base', baseCommit, headCommit]);
      const mergeBaseSha = mergeBase.code === 0 ? mergeBase.stdout.toString('utf8').trim() : null;
      const [behind = '0', ahead = '0'] = (await git(['rev-list', '--left-right', '--count', `${baseCommit}...${headCommit}`])).trim().split(/\s+/);
      const from = mergeBaseSha ?? baseCommit;
      const pathspec = prefix ? ['--', prefix] : [];
      const nameStatus = (await git(['diff', '--no-renames', '--name-status', '-z', from, headCommit, ...pathspec])).split('\0').filter(Boolean);
      const numstat = (await git(['diff', '--no-renames', '--numstat', '-z', from, headCommit, ...pathspec])).split('\0').filter(Boolean);
      const counts = new Map<string, { additions: number; deletions: number }>();
      for (const line of numstat) {
        const [added, deleted, file] = line.split('\t');
        if (file) counts.set(file, { additions: Number(added) || 0, deletions: Number(deleted) || 0 });
      }
      const files: BranchComparisonFile[] = [];
      for (let index = 0; index + 1 < nameStatus.length; index += 2) {
        const file = nameStatus[index + 1];
        if (!file.startsWith(prefix)) continue;
        files.push({
          path: file.slice(prefix.length),
          status: STATUS_MAP[nameStatus[index][0]] ?? 'changed',
          ...(counts.get(file) ?? { additions: 0, deletions: 0 }),
        });
      }
      return { aheadBy: Number(ahead) || 0, behindBy: Number(behind) || 0, mergeBaseSha, files };
    },
  };
}
