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
import { requestChange } from '#modules/lending/application/approvals.js';
import { taxPayload } from '#modules/lending/application/catalog.js';

/** Requests a new tax rule. It applies to new loans once approved. */
export async function POST(req: EndpointRequest) {
  const guard = await requirePermission('taxes', 'create');
  if (isGuardFailure(guard)) return guard.response;
  const { user } = guard;
  if (user.providerId)
    return jsonError('Taxes apply to every provider, so only platform staff can change them.', 403);

  const body = await readJsonBody<Record<string, unknown>>(req);
  if (body instanceof EndpointResponse) return body;

  return handle(async () => {
    const change = await requestChange({
      kind: 'TaxRule.CREATE',
      payload: taxPayload(body),
      summary: `Create tax rule ${String(body.name ?? '')}`,
      user,
    });
    return {
      ok: true,
      message: 'Tax rule submitted for approval. New loans use it once approved.',
      changeId: change.id,
    };
  });
}
