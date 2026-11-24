import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  assertProviderAccess,
  handle,
  isGuardFailure,
  readJsonBody,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { requestChange } from '#modules/lending/application/approvals.js';

export async function POST(req: EndpointRequest) {
  const guard = await requirePermission('products', 'create');
  if (isGuardFailure(guard)) return guard.response;
  const body = await readJsonBody(req);
  if (body instanceof EndpointResponse) return body;

  return handle(async () => {
    assertProviderAccess(guard.user, String(body.providerId ?? ''), 'Provider');
    const change = await requestChange({
      kind: 'Product.CREATE',
      payload: body,
      summary: `Create product ${String(body.name ?? '')}`,
      user: guard.user,
    });
    return {
      ok: true,
      message: 'Product submitted for approval. It is created as a draft once approved.',
      changeId: change.id,
    };
  });
}
