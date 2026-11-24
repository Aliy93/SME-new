import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { dayFromDate, dayToIso } from '#modules/lending/domain/business-date.js';
import { DOCUMENT_KINDS, type DocumentKind } from '#modules/lending/domain/document-kinds.js';
import {
  canReviewDocument,
  canViewBorrowerDocument,
  reviewerScopeError,
} from '#modules/lending/application/borrower-documents.js';

/** Data for admin/documents/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const doc = await prisma.borrowerDocument.findUnique({
    where: { id },
    include: {
      borrower: { select: { id: true, fullName: true, phoneNumber: true, status: true } },
      documentType: {
        select: {
          name: true,
          description: true,
          kind: true,
          requiresExpiry: true,
          scope: true,
          provider: { select: { name: true } },
        },
      },
    },
  });
  if (!doc || !(await canViewBorrowerDocument(user, doc))) notFound();
  const [history, duplicates] = await Promise.all([
    prisma.borrowerDocument.findMany({
      where: { borrowerId: doc.borrowerId, documentTypeId: doc.documentTypeId },
      orderBy: { version: 'desc' },
    }),
    // The same file under another borrower is worth a second look before approving.
    doc.sha256
      ? prisma.borrowerDocument.findMany({
          where: { sha256: doc.sha256, NOT: { borrowerId: doc.borrowerId } },
          select: {
            id: true,
            borrower: { select: { id: true, fullName: true, phoneNumber: true } },
            documentType: { select: { name: true } },
          },
          take: 10,
        })
      : Promise.resolve([]),
  ]);
  const kind = (
    doc.documentType.kind in DOCUMENT_KINDS ? doc.documentType.kind : 'FILE'
  ) as DocumentKind;
  const owner = doc.documentType.provider?.name ?? 'Bank';
  const approvedNow = history.find((v) => v.status === 'APPROVED' && v.id !== doc.id);
  const open = doc.status === 'PENDING';
  const mayDecide = open && canReviewDocument(user, doc.providerId);
  const scopeNote = open ? reviewerScopeError(user, doc.providerId) : null;
  const expiryIso = doc.expiresOn ? dayToIso(dayFromDate(doc.expiresOn)) : '';
  return { approvedNow, doc, duplicates, expiryIso, history, kind, mayDecide, owner, scopeNote };
}
