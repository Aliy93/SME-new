import type { Day } from '#modules/lending/domain/business-date.js';
import { delinquency, type EngineLoanStatus, type LoanState } from '#modules/lending/domain/engine.js';
import type { Cents } from '#modules/lending/domain/money.js';

/**
 * A loan as stored: its header, the terms snapshot it was granted on, every
 * balance in minor units, and its installments. Once disbursed, the engine
 * works on LoanState (stateOf) and the repository writes the result back.
 */
export interface InstallmentRecord {
  id: string;
  number: number;
  dueDay: Day;
  principalDue: Cents;
  principalPaid: Cents;
  penaltyAccrued: Cents;
  penaltyPaid: Cents;
  settledAt: Date | null;
}

export interface LoanBalances {
  principalOutstanding: Cents;
  interestOutstanding: Cents;
  feeOutstanding: Cents;
  penaltyOutstanding: Cents;
  taxOutstanding: Cents;
  creditBalance: Cents;
  interestAccrued: Cents;
  feeCharged: Cents;
  penaltyAccrued: Cents;
  taxAccrued: Cents;
  principalPaid: Cents;
  interestPaid: Cents;
  feePaid: Cents;
  penaltyPaid: Cents;
  taxPaid: Cents;
  writtenOff: Cents;
  overduePrincipal: Cents;
  daysPastDue: number;
  maxDaysPastDue: number;
}

export interface LoanRecord extends LoanBalances {
  id: string;
  loanNumber: string;
  applicationId: string;
  borrowerId: string;
  providerId: string;
  productId: string;
  status: string;
  principalAmount: Cents;
  /** The terms snapshot (JSON), fixed when the loan was created. */
  terms: string;
  disbursementAccount: string;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  accruedThrough: Day | null;
  score: number | null;
  repaymentBehavior: string | null;
  closedAt: Date | null;
  createdAt: Date;
  installments: InstallmentRecord[];
}

/** Changes that go with a state write (dates set at disbursement, closing). */
export interface LoanStateExtras {
  disbursementDay?: Day;
  maturityDay?: Day;
  closedAt?: Date | null;
  repaymentBehavior?: string | null;
}

const ENGINE_STATUSES: readonly EngineLoanStatus[] = ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF'];

export function isEngineManaged(status: string): status is EngineLoanStatus {
  return (ENGINE_STATUSES as readonly string[]).includes(status);
}

/** The stored loan as engine state. Only valid once the loan has been disbursed. */
export function stateOf(loan: LoanRecord): LoanState {
  if (!isEngineManaged(loan.status)) {
    throw new Error(`Loan ${loan.loanNumber} has not been disbursed (status ${loan.status}).`);
  }
  if (loan.disbursementDay === null || loan.maturityDay === null || loan.accruedThrough === null) {
    throw new Error(`Loan ${loan.loanNumber} is missing its disbursement dates.`);
  }
  return {
    status: loan.status,
    disbursementDay: loan.disbursementDay,
    maturityDay: loan.maturityDay,
    accruedThrough: loan.accruedThrough,
    principal: loan.principalOutstanding,
    interest: loan.interestOutstanding,
    fee: loan.feeOutstanding,
    penalty: loan.penaltyOutstanding,
    tax: loan.taxOutstanding,
    credit: loan.creditBalance,
    interestAccrued: loan.interestAccrued,
    feeCharged: loan.feeCharged,
    penaltyAccrued: loan.penaltyAccrued,
    taxAccrued: loan.taxAccrued,
    principalPaid: loan.principalPaid,
    interestPaid: loan.interestPaid,
    feePaid: loan.feePaid,
    penaltyPaid: loan.penaltyPaid,
    taxPaid: loan.taxPaid,
    writtenOff: loan.writtenOff,
    maxDaysPastDue: loan.maxDaysPastDue,
    installments: [...loan.installments]
      .sort((a, b) => a.number - b.number)
      .map((i) => ({
        number: i.number,
        dueDay: i.dueDay,
        principalDue: i.principalDue,
        principalPaid: i.principalPaid,
        penaltyAccrued: i.penaltyAccrued,
        penaltyPaid: i.penaltyPaid,
      })),
  };
}

/** Every balance, from engine state (arrears measured at the accrual date). */
export function balancesOf(state: LoanState): LoanBalances & { status: string; accruedThrough: Day } {
  const arrears = delinquency(state, state.accruedThrough);
  return {
    status: state.status,
    accruedThrough: state.accruedThrough,
    principalOutstanding: state.principal,
    interestOutstanding: state.interest,
    feeOutstanding: state.fee,
    penaltyOutstanding: state.penalty,
    taxOutstanding: state.tax,
    creditBalance: state.credit,
    interestAccrued: state.interestAccrued,
    feeCharged: state.feeCharged,
    penaltyAccrued: state.penaltyAccrued,
    taxAccrued: state.taxAccrued,
    principalPaid: state.principalPaid,
    interestPaid: state.interestPaid,
    feePaid: state.feePaid,
    penaltyPaid: state.penaltyPaid,
    taxPaid: state.taxPaid,
    writtenOff: state.writtenOff,
    overduePrincipal: arrears.overduePrincipal,
    daysPastDue: arrears.daysPastDue,
    maxDaysPastDue: state.maxDaysPastDue,
  };
}

/** What the borrower owes now on a stored loan. */
export function owedOf(loan: LoanBalances): Cents {
  return (
    loan.principalOutstanding +
    loan.interestOutstanding +
    loan.feeOutstanding +
    loan.penaltyOutstanding +
    loan.taxOutstanding
  );
}
