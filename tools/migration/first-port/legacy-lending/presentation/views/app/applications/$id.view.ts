import { describeOutstanding } from '#modules/lending/application/borrower-documents.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import {
  outstandingDocuments,
  productChecklist,
} from '#modules/lending/application/borrower-documents.js';

/** Data for (borrower)/applications/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const { borrower } = await requireBorrowerPage();
  const { id } = await params;
  const application = await prisma.loanApplication.findFirst({
    where: { id, borrowerId: borrower.id },
    include: {
      product: { select: { name: true } },
      provider: { select: { name: true, colorHex: true, icon: true } },
    },
  });
  if (!application) notFound();
  const missing =
    application.status === 'SUBMITTED'
      ? outstandingDocuments(await productChecklist(prisma, borrower.id, application.productId))
      : [];
  const missingText = describeOutstanding(missing);
  return { application, missing, missingText };
}
