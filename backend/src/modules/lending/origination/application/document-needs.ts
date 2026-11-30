import type { ProductDocumentNeeds } from '#modules/lending/borrowers/application/borrower-documents.service.js';
import type { LoanProduct } from '#modules/lending/catalogue/domain/product.entity.js';
import { toCents } from '#modules/lending/domain/money.js';

/** What a product asks of a borrower's documents: its own types, and its size for the bank's amount limits. */
export const documentNeeds = (p: LoanProduct): ProductDocumentNeeds => ({
  id: p.id,
  providerId: p.providerId,
  documentTypeIds: p.definition().documentTypeIds,
  maxAmount: toCents(p.definition().maxAmount),
});
