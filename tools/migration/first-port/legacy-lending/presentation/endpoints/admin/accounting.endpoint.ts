import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  ApiError,
  assertProviderAccess,
  handle,
  isGuardFailure,
  jsonError,
  readJsonBody,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { requestChange } from '#modules/lending/application/approvals.js';
import { createAuditLog } from '#modules/lending/infrastructure/audit-log.js';
import { runAccrualBatch } from '#modules/lending/application/loan-service.js';

export async function POST(req: EndpointRequest) {
  const guard = await requirePermission('accounting', 'read');
  if (isGuardFailure(guard)) return guard.response;
  const { user } = guard;
  const body = await readJsonBody<Record<string, unknown>>(req);
  if (body instanceof EndpointResponse) return body;
  const action = String(body.action || '');

  return handle(async () => {
    if (action === 'run-accruals') {
      if (!hasPermission(user, 'accounting', 'update') || user.providerId) {
        return jsonError('Only platform finance staff can run the accrual batch.', 403);
      }
      const result = await runAccrualBatch();
      await createAuditLog({
        actorId: user.id,
        actorName: user.fullName,
        action: 'ACCRUAL_BATCH_RUN',
        details: { ...result, errors: result.errors.slice(0, 20) },
      });
      return {
        ok: true,
        message: `Accrued ${result.processed} loan(s); ${result.posted} journal(s) posted${result.failed ? `, ${result.failed} failed` : ''}.`,
        result: { ...result, errors: result.errors.slice(0, 20) },
      };
    }

    if (!hasPermission(user, 'accounting', 'create')) {
      return jsonError('You do not have permission to request postings.', 403);
    }
    const providerId = String(body.providerId || '');
    assertProviderAccess(user, providerId, 'Provider');
    const provider = await prisma.loanProvider.findUnique({
      where: { id: providerId },
      select: { name: true },
    });
    if (!provider) throw new ApiError(404, 'Provider not found.');

    if (action === 'capital') {
      const direction = String(body.direction || '');
      const change = await requestChange({
        kind: 'Capital.POST',
        entityId: providerId,
        payload: {
          direction,
          amount: body.amount,
          reference: body.reference,
          note: body.note || undefined,
        },
        summary: `${direction === 'WITHDRAW' ? 'Withdraw' : 'Inject'} ${String(body.amount)} capital — ${provider.name}`,
        user,
      });
      return {
        ok: true,
        message: 'Capital movement requested. It posts once approved.',
        changeId: change.id,
      };
    }

    if (action === 'tax-remittance') {
      const change = await requestChange({
        kind: 'TaxRemittance.POST',
        entityId: providerId,
        payload: { amount: body.amount, reference: body.reference },
        summary: `Remit ${String(body.amount)} tax — ${provider.name}`,
        user,
      });
      return {
        ok: true,
        message: 'Tax remittance requested. It posts once approved.',
        changeId: change.id,
      };
    }

    return jsonError('Unknown action.', 400);
  });
}
