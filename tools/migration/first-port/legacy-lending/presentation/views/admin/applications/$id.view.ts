import { describeOutstanding } from '#modules/lending/application/borrower-documents.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { centsToNumber, toCents } from '#modules/lending/domain/money.js';
import { parseRequiredDocuments } from '#modules/lending/infrastructure/documents.js';
import { parseDocumentSnapshot } from '#modules/lending/domain/document-requirements.js';
import {
  outstandingDocuments,
  productChecklist,
} from '#modules/lending/application/borrower-documents.js';
import { evaluateEligibility } from '#modules/lending/application/eligibility.js';
import { prepareCoreBankingForProduct } from '#modules/lending/application/core-banking-profile.js';

/** Data for admin/applications/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const application = await prisma.loanApplication.findUnique({
    where: { id },
    include: {
      borrower: true,
      product: true,
      provider: { select: { name: true } },
      documents: { orderBy: { uploadedAt: 'asc' } },
      answers: true,
    },
  });
  if (!application || (user.providerId && application.providerId !== user.providerId)) notFound();
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const open = application.status === 'SUBMITTED';
  const checklist = open
    ? await productChecklist(prisma, application.borrowerId, application.productId)
    : [];
  const missing = outstandingDocuments(checklist);
  const snapshot = parseDocumentSnapshot(application.documentSnapshot);
  const legacyNames = new Map(
    parseRequiredDocuments(application.product.requiredDocuments).map((d) => [d.key, d.name]),
  );
  if (open) await prepareCoreBankingForProduct(application.borrowerId, application.productId);
  const now = open
    ? await evaluateEligibility(prisma, application.borrower, application.productId, {
        excludeApplicationId: application.id,
      })
    : null;
  const canDecide = open && hasPermission(user, 'applications', 'approve');
  const requested = centsToNumber(toCents(application.requestedAmount));
  const missingText = describeOutstanding(missing);
  return {
    application,
    canDecide,
    checklist,
    currency,
    legacyNames,
    missing,
    missingText,
    now,
    open,
    requested,
    snapshot,
  };
}
