import { isPublicMarkdown } from './collectionProjection.ts';
import { NEW_PAGE_BASE_SHA, StalePageError } from './editContracts.ts';
import type {
  EditActor,
  EditReceiptBinding,
  EditPageInput,
  EditPolicy,
  EditReceipt,
  EditReceiptStore,
  WikiRepository,
} from './editContracts.ts';
import { frontmatterStatus } from './frontmatter.ts';
import { ApiError } from './httpErrors.ts';
import { contributorWikiBranchFor, isContributorBranch, isSafeBranch, type WikiBranchMode } from './wikiRepositoryConfig.ts';

type EditDependencies = {
  repository: WikiRepository;
  receipts: EditReceiptStore;
  policy: EditPolicy;
  /** `contributor`：只准寫登入者本人的 `contrib/u-<userId>/wiki`，衝突直接 409，不寫 `candidates/`。 */
  branchMode?: WikiBranchMode;
  prepareContributorBranch?: () => Promise<void>;
};

/** Q1：個人分支上只准在這些目錄新建頁面，且起始狀態必須是 `status: draft`。 */
export const DRAFT_PAGE_DIRECTORIES = ['questions', 'cases', 'platforms', 'strategies'] as const;

const NEW_PAGE_SEGMENT = /^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/;

function trailerValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ');
}

function messageFor(actor: EditActor, input: EditPageInput): string {
  return `${input.reason}\n\nHatWiki-User-ID: ${actor.userId}\nHatWiki-Login: ${trailerValue(actor.login)}\nHatWiki-Request-ID: ${trailerValue(input.requestId)}`
    + (actor.agent ? `\nHatWiki-Agent: ${trailerValue(actor.agent)}` : '');
}

function sameBytes(left: string, right: string): boolean {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  return leftBytes.length === rightBytes.length && leftBytes.every((byte, index) => byte === rightBytes[index]);
}

async function editBinding(actor: EditActor, input: EditPageInput): Promise<EditReceiptBinding> {
  // 第五格固定為空字串（原 sourceTaskId，已停用），讓既有 D1 收據的雜湊維持相容。
  const payload = input.ref === undefined
    ? JSON.stringify([input.pageId, input.baseSha, input.content, input.reason, ''])
    : JSON.stringify([input.pageId, input.baseSha, input.content, input.reason, '', input.ref]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return {
    actorUserId: actor.userId,
    pageId: input.pageId,
    inputSha256: Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
}

function sameBinding(receipt: EditReceipt & { actorUserId?: number | null; pageId?: string | null; inputSha256?: string | null }, binding: EditReceiptBinding): boolean {
  return receipt.actorUserId === binding.actorUserId && receipt.pageId === binding.pageId && receipt.inputSha256 === binding.inputSha256;
}

function publicReceipt(receipt: EditReceipt & { actorUserId?: number | null; pageId?: string | null; inputSha256?: string | null }): EditReceipt {
  const { actorUserId: _actor, pageId: _page, inputSha256: _hash, ...view } = receipt;
  return view;
}

function isTrimmedNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim();
}

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isCanonicalPageId(pageId: unknown): pageId is string {
  return isTrimmedNonEmpty(pageId)
    && !pageId.startsWith('/')
    && !/\.md$/i.test(pageId)
    && !/[\u0000-\u001f\u007f\\?#]/.test(pageId)
    && pageId.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** 新建頁的路徑：白名單目錄下、至少兩層、每段為小寫 slug，且不是 index/log/schema。 */
export function isDraftCreatablePageId(pageId: unknown): pageId is string {
  if (!isCanonicalPageId(pageId)) return false;
  const segments = pageId.split('/');
  return segments.length >= 2
    && (DRAFT_PAGE_DIRECTORIES as readonly string[]).includes(segments[0])
    && segments.every((segment) => NEW_PAGE_SEGMENT.test(segment))
    && !['index', 'log', 'schema', 'catalog'].includes(segments.at(-1) as string);
}

function isValidInput(input: EditPageInput): boolean {
  return isTrimmedNonEmpty(input.requestId)
    && !/[\r\n]/.test(input.requestId)
    && isCanonicalPageId(input.pageId)
    && isTrimmedNonEmpty(input.baseSha)
    && !/\s/.test(input.baseSha)
    && isNonBlank(input.content)
    && isNonBlank(input.reason)
    && input.reason.length <= 160
    && !/[\r\n]/.test(input.reason)
    && (input.ref === undefined || input.ref === 'main' || (isSafeBranch(input.ref) && isContributorBranch(input.ref)));
}

function isValidActor(actor: EditActor): boolean {
  return Number.isSafeInteger(actor.userId)
    && actor.userId > 0
    && isTrimmedNonEmpty(actor.login)
    && !/[\r\n]/.test(actor.login);
}

function isProtectedPage(pageId: string, protectedPaths: string[]): boolean {
  return protectedPaths.some((protectedPath) => {
    if (protectedPath.endsWith('/**')) {
      const prefix = protectedPath.slice(0, -3);
      return prefix !== '' && (pageId === prefix || pageId.startsWith(`${prefix}/`));
    }
    return pageId === protectedPath;
  });
}

function changedByteCount(before: string, after: string): number {
  const beforeBytes = new TextEncoder().encode(before);
  const afterBytes = new TextEncoder().encode(after);
  let start = 0;
  while (start < beforeBytes.length && start < afterBytes.length && beforeBytes[start] === afterBytes[start]) start += 1;

  let beforeEnd = beforeBytes.length;
  let afterEnd = afterBytes.length;
  // ponytail: A single changed span safely overestimates disjoint edits without adding a diff dependency.
  while (beforeEnd > start && afterEnd > start && beforeBytes[beforeEnd - 1] === afterBytes[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return beforeEnd - start + afterEnd - start;
}

/** contributor 模式的寫入邊界：只准登入者本人的 `contrib/u-<userId>/wiki`，`undefined` 與 `main` 一律拒絕。 */
function assertContributorWriteRef(actor: EditActor, ref: string | undefined): string {
  const allowedRef = contributorWikiBranchFor(actor.userId);
  if (ref !== allowedRef) {
    throw new ApiError(ref === undefined || ref === 'main' ? 'main_write_forbidden' : 'write_ref_forbidden', 403, {
      ref: ref ?? null,
      allowedRef,
    });
  }
  return allowedRef;
}

function assertNewDraftPage(pageId: string, content: string): void {
  if (!isDraftCreatablePageId(pageId)) {
    throw new ApiError('new_page_forbidden', 403, { reason: 'directory_not_allowed', allowedDirectories: [...DRAFT_PAGE_DIRECTORIES] });
  }
  if (frontmatterStatus(content) !== 'draft') {
    throw new ApiError('new_page_forbidden', 403, { reason: 'status_must_be_draft' });
  }
}

export function createEditPageService({ repository, receipts, policy, branchMode = 'off', prepareContributorBranch }: EditDependencies) {
  const contributorMode = branchMode === 'contributor';

  async function completePage(input: EditPageInput, revision: string, binding: EditReceiptBinding, claimToken: string, recovered = false): Promise<EditReceipt> {
    const readback = await repository.readPage(input.pageId, revision);
    if (!readback || !sameBytes(readback.content, input.content)) throw new Error('readback_mismatch');

    const head = recovered ? await repository.readPage(input.pageId, input.ref) : readback;
    if (head?.sha !== readback.sha) {
      // F8 部分成功：Git 已有這次提交，但 D1 收據沒寫成，而分支 head 之後又前進了。
      // 不能把舊收據補成成功（head 已不是這份內容），改回可操作的 409：附上已提交的 revision 與目前 baseSha。
      throw new ApiError('recovery_head_advanced', 409, {
        requestId: input.requestId,
        revision,
        currentBaseSha: head?.sha ?? null,
        ...(input.ref ? { ref: input.ref } : {}),
        recovery: 'reload_and_resubmit_with_new_request_id',
      });
    }
    const pendingLive = contributorMode || Boolean(input.ref && isContributorBranch(input.ref));

    const receipt: EditReceipt = { requestId: input.requestId, status: pendingLive ? 'pending_live' : 'committed', revision };
    await receipts.put(receipt, binding, claimToken);
    return receipt;
  }

  async function completeConflict(input: EditPageInput, candidateRevision: string | undefined, binding: EditReceiptBinding, claimToken: string, currentBaseSha?: string | null): Promise<EditReceipt> {
    const receipt: EditReceipt = {
      requestId: input.requestId,
      status: 'conflict',
      ...(candidateRevision ? { candidateRevision } : {}),
    };
    await receipts.put(receipt, binding, claimToken);
    return currentBaseSha === undefined ? receipt : { ...receipt, currentBaseSha };
  }

  async function releaseClaim(requestId: string, claimToken: string): Promise<void> {
    try {
      await receipts.release?.(requestId, claimToken);
    } catch {
      // 釋放失敗時租約會自然過期；不要蓋掉原本的錯誤。
    }
  }

  async function editClaimed(actor: EditActor, input: EditPageInput, binding: EditReceiptBinding, claimToken: string, creating: boolean): Promise<EditReceipt> {
    const recovered = await repository.findRequestRevision(input.pageId, input.requestId, { actorUserId: actor.userId }, input.ref);
    if (recovered?.kind === 'page') return completePage(input, recovered.revision, binding, claimToken, true);
    if (recovered?.kind === 'candidate') return completeConflict(input, recovered.revision, binding, claimToken);

    if (isProtectedPage(input.pageId, policy.protectedPaths)) {
      const receipt: EditReceipt = { requestId: input.requestId, status: 'approval_required' };
      await receipts.put(receipt, binding, claimToken);
      return receipt;
    }

    const current = await repository.readPage(input.pageId, input.ref);
    if (creating && current) throw new ApiError('page_exists', 409, { pageId: input.pageId, currentBaseSha: current.sha });
    if (!creating && !current) throw new Error('page_not_found');

    if (changedByteCount(current?.content ?? '', input.content) > policy.largeEditThreshold) {
      const receipt: EditReceipt = { requestId: input.requestId, status: 'approval_required' };
      await receipts.put(receipt, binding, claimToken);
      return receipt;
    }

    const handleStale = async (currentBaseSha: string | null) => {
      // F8：contributor 模式不再把候選稿 commit 進 `candidates/`，直接回衝突，稿件留在前端重試。
      if (contributorMode) return completeConflict(input, undefined, binding, claimToken, currentBaseSha);
      const candidate = await repository.saveCandidate({
        pageId: input.pageId,
        content: input.content,
        requestId: input.requestId,
        message: messageFor(actor, input),
        ...(input.ref ? { ref: input.ref } : {}),
      });
      return completeConflict(input, candidate.revision, binding, claimToken);
    };

    if (!creating && current && current.sha !== input.baseSha) return handleStale(current.sha);

    let revision: string;
    try {
      ({ revision } = await repository.commitPage({
        pageId: input.pageId,
        ...(creating ? {} : { baseSha: input.baseSha }),
        content: input.content,
        message: messageFor(actor, input),
        ...(input.ref ? { ref: input.ref } : {}),
      }));
    } catch (error) {
      if (error instanceof StalePageError) {
        if (!contributorMode) return handleStale(null);
        const latest = await repository.readPage(input.pageId, input.ref).catch(() => null);
        return handleStale(latest?.sha ?? null);
      }
      throw error;
    }
    return completePage(input, revision, binding, claimToken);
  }

  return {
    async edit(actor: EditActor, input: EditPageInput): Promise<EditReceipt> {
      if (!isValidActor(actor)) throw new Error('invalid_actor');
      if (!isValidInput(input)) throw new Error('invalid_input');
      const creating = input.baseSha === NEW_PAGE_BASE_SHA;
      if (contributorMode) {
        assertContributorWriteRef(actor, input.ref);
        // 公開分支只收公開 Markdown：要有 type/title，不可是 private、raw/、_ 開頭、schema/log。
        if (!isPublicMarkdown(input.pageId, input.content)) throw new ApiError('non_public_page', 400, { pageId: input.pageId });
        if (creating) assertNewDraftPage(input.pageId, input.content);
        await prepareContributorBranch?.();
      } else if (creating) {
        throw new ApiError('new_page_forbidden', 403, { reason: 'contributor_mode_required' });
      }
      const binding = await editBinding(actor, input);

      const existing = await receipts.get(input.requestId);
      if (existing) {
        if (!sameBinding(existing, binding)) throw new Error('request_conflict');
        return publicReceipt(existing);
      }
      const claim = await receipts.claim(input.requestId, binding);
      if (claim.status === 'conflict') throw new Error('request_conflict');
      if (claim.status === 'in_progress') throw new Error('request_in_progress');
      const claimToken = claim.token;

      try {
        return await editClaimed(actor, input, binding, claimToken, creating);
      } catch (error) {
        // 沒寫成收據就放掉租約：429／409／404 後可用同一個 requestId 立即重試（重試會先跑 Git 復原檢查）。
        await releaseClaim(input.requestId, claimToken);
        throw error;
      }
    },
  };
}
