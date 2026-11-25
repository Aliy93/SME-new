import type {
  CbsAccount,
  CbsCustomerInfo,
  CbsStatementLine,
  DisbursementCallResult,
} from '#modules/lending/domain/core-banking-data.js';

/**
 * Core banking as the lending module uses it: the accounts a phone number
 * holds, sending a loan's money, and the customer information and statements
 * credit scoring reads.
 */
export interface LendingCoreBanking {
  /** True when core banking is simulated (development only): no real money moves. */
  readonly simulated: boolean;
  /**
   * Accounts core banking holds for this phone number. `timeoutMs` lets sign-in,
   * which must not hang on a slow bank, give up sooner than a refresh.
   */
  customerAccounts(phone: string, options?: { timeoutMs?: number }): Promise<CbsAccount[]>;
  /** Sends one disbursement; never throws (the outcome says what is known). */
  disburse(input: {
    requestId: string;
    creditAccount: string;
    amount: string;
    providerCode: string;
    loanNumber: string;
  }): Promise<DisbursementCallResult>;
  customerInfo(accountNumber: string): Promise<CbsCustomerInfo>;
  /** May take minutes (a first read of the day): only ever called in the background. */
  statement(accountNumber: string, from: Date, to: Date): Promise<CbsStatementLine[]>;
}

export const LENDING_CORE_BANKING = Symbol('LendingCoreBanking');
