import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  handle,
  isGuardFailure,
  jsonError,
  readJsonBody,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { decideChange, withdrawChange } from '#modules/lending/application/approvals.js';

/** Approve, reject, or (for the maker) withdraw a pending change. */
export async function POST(req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const body = await readJsonBody<{ decision?: string; comment?: string }>(req);
  if (body instanceof EndpointResponse) return body;
  const decision = String(body.decision || '').toUpperCase();
  const comment = body.comment ? String(body.comment).trim().slice(0, 2000) : null;
  const { id } = await params;

  if (decision === 'WITHDRAW') {
    const guard = await requirePermission('approvals', 'read');
    if (isGuardFailure(guard)) return guard.response;
    return handle(async () => {
      await withdrawChange(id, guard.user, comment);
      return { ok: true, message: 'Request withdrawn.' };
    });
  }

  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    return jsonError('Decision must be APPROVED, REJECTED or WITHDRAW.', 400);
  }
  if (decision === 'REJECTED' && !comment) {
    return jsonError('Give a reason when rejecting a request.', 400, { field: 'comment' });
  }

  const guard = await requirePermission('approvals', 'approve');
  if (isGuardFailure(guard)) return guard.response;
  return handle(async () => {
    const outcome = await decideChange(id, decision, guard.user, comment);
    return { ok: true, message: outcome.message, result: outcome.result };
  });
}
