import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  ApiError,
  handle,
  isGuardFailure,
  readJsonBody,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { requestChange } from '#modules/lending/application/approvals.js';

export async function POST(req: EndpointRequest) {
  const guard = await requirePermission('providers', 'create');
  if (isGuardFailure(guard)) return guard.response;
  const body = await readJsonBody(req);
  if (body instanceof EndpointResponse) return body;

  return handle(async () => {
    if (guard.user.providerId)
      throw new ApiError(403, 'Provider staff cannot create other providers.');
    const change = await requestChange({
      kind: 'Provider.CREATE',
      payload: body,
      summary: `Create provider ${String(body.name ?? '')}`,
      user: guard.user,
    });
    return {
      ok: true,
      message: 'Provider creation requested. It is created once approved.',
      changeId: change.id,
    };
  });
}
