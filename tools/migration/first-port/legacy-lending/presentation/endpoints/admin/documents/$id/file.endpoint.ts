import {
  EndpointResponse,
  type EndpointRequest,
} from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  isGuardFailure,
  jsonError,
  requirePermission,
} from '#modules/lending/presentation/http/api.js';
import { readDocument } from '#modules/lending/infrastructure/documents.js';
import { createAuditLog } from '#modules/lending/infrastructure/audit-log.js';
import { canViewBorrowerDocument } from '#modules/lending/application/borrower-documents.js';

/**
 * Serves a borrower document to staff allowed to see it: bank staff any, a
 * provider's staff their own and the bank's documents of borrowers they deal
 * with. Always as an attachment with the type sniffed at upload — never
 * rendered inline on our origin.
 */
export async function GET(_req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('documents', 'read');
  if (isGuardFailure(guard)) return guard.response;
  const { id } = await params;

  const doc = await prisma.borrowerDocument.findUnique({
    where: { id },
    include: { documentType: { select: { name: true } } },
  });
  if (
    !doc ||
    !doc.storageName ||
    !doc.mimeType ||
    !(await canViewBorrowerDocument(guard.user, doc))
  ) {
    return jsonError('Document not found.', 404);
  }

  const data = await readDocument(doc.storageName);
  if (!data) return jsonError('Document not found.', 404);

  await createAuditLog({
    actorId: guard.user.id,
    actorName: guard.user.fullName,
    action: 'DOCUMENT_VIEWED',
    entity: 'Borrower',
    entityId: doc.borrowerId,
    details: { documentId: doc.id, documentType: doc.documentType.name, version: doc.version },
  });

  return new EndpointResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': doc.mimeType,
      'Content-Length': String(data.length),
      'Content-Disposition': `attachment; filename="${(doc.fileName ?? 'document').replace(/"/g, '')}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
