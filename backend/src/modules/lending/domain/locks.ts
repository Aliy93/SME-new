/**
 * Names of the application locks that serialise a read-then-write (is there
 * enough in the fund, is the borrower under their limit, what does this loan
 * owe now). The lock lives in the database, so it also serialises across
 * instances, and is released when the transaction ends.
 *
 * Lock order is fixed to rule out deadlocks: borrower → provider funds → loan.
 * Code that needs more than one takes them in that order.
 */
export const lockNames = {
  borrower: (borrowerId: string) => `sme:borrower:${borrowerId}`,
  providerFunds: (providerId: string) => `sme:funds:${providerId}`,
  loan: (loanId: string) => `sme:loan:${loanId}`,
  change: (changeId: string) => `sme:change:${changeId}`,
  /** A borrower's document versions. Always taken on its own, never alongside another lock. */
  documents: (borrowerId: string) => `sme:documents:${borrowerId}`,
};
