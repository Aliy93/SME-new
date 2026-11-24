import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  ApiError,
  handle,
  isGuardFailure,
  jsonError,
  readJsonBody,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { requestChange } from '#modules/lending/application/approvals.js';
import { taxPayload, taxRuleSchema } from '#modules/lending/application/catalog.js';

/** Requests a change to a tax rule. Loans already issued keep the tax they were given. */
export async function POST(req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('taxes', 'update');
  if (isGuardFailure(guard)) return guard.response;
  const { user } = guard;
  if (user.providerId)
    return jsonError('Taxes apply to every provider, so only platform staff can change them.', 403);

  const body = await readJsonBody<Record<string, unknown>>(req);
  if (body instanceof EndpointResponse) return body;
  const { id } = await params;

  return handle(async () => {
    const tax = await prisma.taxRule.findUnique({ where: { id } });
    if (!tax) throw new ApiError(404, 'Tax rule not found.');
    const change = await requestChange({
      kind: 'TaxRule.UPDATE',
      entityId: id,
      payload: taxPayload(body),
      previousData: taxRuleSchema.parse({ ...tax, ratePercent: tax.ratePercent.toString() }),
      summary: `Update tax rule ${tax.name}`,
      user,
    });
    return {
      ok: true,
      message: 'Tax change submitted for approval. Existing loans keep their original tax.',
      changeId: change.id,
    };
  });
}
