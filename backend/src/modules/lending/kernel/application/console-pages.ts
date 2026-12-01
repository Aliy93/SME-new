/**
 * Addresses of the console's pages, for the links the API hands out (what an
 * approval request is about, what needs attention). The frontend owns the
 * pages (frontend/src/app/(app)/admin); console-pages.spec.ts checks that each
 * of these exists there.
 */
export const consolePages = {
  applications: '/admin/applications',
  application: (id: string) => `/admin/applications/${id}`,
  documents: '/admin/documents',
  /** The review queue, narrowed to documents past the review-time target. */
  documentsOverdue: '/admin/documents?only=overdue',
  documentTypes: '/admin/document-types',
  taxes: '/admin/taxes',
  disbursements: (status: string) => `/admin/disbursements?status=${status}`,
  creditScoring: (providerId: string) => `/admin/credit-scoring?providerId=${providerId}`,
  borrower: (id: string) => `/admin/borrowers/${id}`,
  loan: (id: string) => `/admin/loans/${id}`,
  product: (id: string) => `/admin/products/${id}`,
  provider: (id: string) => `/admin/providers/${id}`,
} as const;
