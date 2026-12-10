import { NEW_PAGE_BASE_SHA, type EditActor, type EditPageInput, type EditReceipt } from './editContracts.ts';
import { apiErrorResponse } from './httpErrors.ts';

type Edit = (actor: EditActor, input: EditPageInput) => Promise<EditReceipt>;

export type EditRequestOptions = {
  /**
   * 伺服器決定的寫入分支。客戶端可以不帶 `ref`；若帶了，必須與它完全相同，
   * 否則（例如 `ref: 'main'` 或別人的分支）直接 403，不會靜默改寫目標。
   */
  writeRef?: string;
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function withEditLinks(receipt: EditReceipt, pageId: string, requestUrl: string, repository: string): EditReceipt {
  const revision = receipt.revision ?? receipt.candidateRevision;
  return {
    ...receipt,
    pageUrl: `${new URL(requestUrl).origin}/wiki/${pageId.split('/').map(encodeURIComponent).join('/')}`,
    ...(revision ? { revisionUrl: `https://github.com/${repository}/commit/${encodeURIComponent(revision)}` } : {}),
  };
}

export async function handleEditRequest(request: Request, actor: EditActor | null, edit: Edit, options: EditRequestOptions = {}): Promise<Response> {
  if (!actor) return json({ error: 'authentication_required' }, 401);
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'cross_origin_request' }, 403);

  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid_input');
    if (body.authorizationConfirmed !== true) return json({ error: 'authorization_required' }, 400);
    if (body.ref !== undefined && (options.writeRef === undefined || body.ref !== options.writeRef)) {
      return json({
        error: body.ref === 'main' ? 'main_write_forbidden' : 'write_ref_forbidden',
        ref: typeof body.ref === 'string' ? body.ref : null,
        ...(options.writeRef ? { allowedRef: options.writeRef } : {}),
      }, 403);
    }
    const receipt = await edit(actor, {
      requestId: body.requestId as string,
      pageId: body.pageId as string,
      // `baseSha: null` 與 `baseSha: "new"` 同義：在個人分支新建 `status: draft` 頁。
      baseSha: (body.baseSha === null ? NEW_PAGE_BASE_SHA : body.baseSha) as string,
      content: body.content as string,
      reason: body.reason as string,
    });
    // F8：衝突一律 409，前端保留稿件，拿 `currentBaseSha` 重新比對後再送。
    if (receipt.status === 'conflict') return json({ error: 'edit_conflict', ...receipt }, 409);
    return json(receipt);
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && error.message === 'invalid_input')) return json({ error: 'invalid_input' }, 400);
    const known = apiErrorResponse(error);
    if (known) return known;
    if (error instanceof Error && error.message === 'page_not_found') return json({ error: 'page_not_found' }, 404);
    if (error instanceof Error && ['request_conflict', 'request_in_progress', 'recovery_head_advanced'].includes(error.message)) return json({ error: error.message }, 409);
    throw error;
  }
}
