/**
 * Names of lending records, for review screens and messages that mention a
 * record another feature owns (a provider's name on a capital posting, a
 * loan's number on a write-off). Read-only.
 */
export interface LoanSubject {
  id: string;
  loanNumber: string;
  providerId: string;
  borrowerId: string;
  borrowerName: string;
  borrowerPhone: string;
}

export interface LendingDirectory {
  providerName(providerId: string | null | undefined): Promise<string | null>;
  providerNames(): Promise<Map<string, string>>;
  loan(loanId: string | null | undefined): Promise<LoanSubject | null>;
  applicationProvider(applicationId: string): Promise<string | null>;
  /** A borrower's home branch; null when unknown. */
  borrowerBranch(borrowerId: string): Promise<string | null>;
  borrower(
    borrowerId: string | null | undefined,
  ): Promise<{ id: string; name: string; phoneNumber: string } | null>;
}

export const LENDING_DIRECTORY = Symbol('LendingDirectory');
