import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { today, type Day } from '#modules/lending/domain/business-date.js';
import {
  accrue,
  applyPayment,
  repaymentBehavior,
  reversePayment,
  writeOff,
  type LoanState,
  type PaymentAllocation,
  type WriteOffAmounts,
} from '#modules/lending/domain/engine.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, type Cents } from '#modules/lending/domain/money.js';
import { compileTerms, parseTerms } from '#modules/lending/domain/terms.js';
import { SYSTEM_ACTOR, type LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  DOCUMENT_NUMBERS,
  type DocumentNumbers,
} from '#modules/lending/kernel/application/ports/document-numbers.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import { LedgerPosting } from '#modules/lending/ledger/application/ledger-posting.service.js';
import type { PostedJournal } from '#modules/lending/ledger/domain/journal.js';
import { stateOf, type LoanRecord } from '../domain/loan.js';
import { LOANS, type LoanRepository } from './ports/loan.repository.js';
import { REPAYMENTS, type RepaymentRecord, type RepaymentRepository } from './ports/repayment.repository.js';

export interface AccrualOutcome {
  loanId: string;
  state: LoanState | null;
  interest: Cents;
  penalty: Cents;
  tax: Cents;
  journalNo: string | null;
}

export interface AccrualBatchResult {
  toDay: Day;
  processed: number;
  posted: number;
  failed: number;
  interest: Cents;
  penalty: Cents;
  tax: Cents;
  errors: Array<{ loanId: string; message: string }>;
  nplFlagged: number;
}

export interface RepaymentInput {
  loanId: string;
  amount: Cents;
  channel: 'SUPERAPP' | 'MANUAL' | 'TEST';
  paymentIntentId?: string | null;
  externalReference?: string | null;
  actor: LendingActor;
  valueDay?: Day;
}

/**
 * The loan book after disbursement: accrual (to the day, before every money
 * movement), repayments (allocated penalties, fees, interest, tax, principal),
 * reversals, write-offs and overpayment refunds — each posted to the
 * provider's ledger in the same transaction, under the loan lock.
 */
@Injectable()
export class LoanBook {
  constructor(
    @Inject(LOANS) private readonly loans: LoanRepository,
    @Inject(REPAYMENTS) private readonly repayments: RepaymentRepository,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(DOCUMENT_NUMBERS) private readonly numbers: DocumentNumbers,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly ledger: LedgerPosting,
    private readonly audit: LendingAuditTrail,
  ) {}

  async find(loanId: string): Promise<LoanRecord> {
    const loan = await this.loans.find(loanId);
    if (!loan) throw new ApiError(404, 'Loan not found.');
    return loan;
  }

  /** Several loans in a few reads (any order); ids with no loan are left out. */
  findMany(loanIds: readonly string[]): Promise<LoanRecord[]> {
    return loanIds.length ? this.loans.findMany(loanIds) : Promise.resolve([]);
  }

  private record(actor: LendingActor, action: string, loanId: string, details?: unknown) {
    this.audit.recordOnCommit({
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.type,
      action,
      entity: 'Loan',
      entityId: loanId,
      details,
    });
  }

  // ── Accrual ───────────────────────────────────────────────────────────────

  /**
   * Brings a loan's balances and its ledger up to `toDay`. Nightly, and before
   * every repayment and write-off, so money is applied to what is owed that day.
   */
  accrue(loanId: string, toDay: Day, actor: LendingActor = SYSTEM_ACTOR): Promise<AccrualOutcome> {
    return this.tx.run(async () => {
      await this.locks.acquire(lockNames.loan(loanId));
      const loan = await this.find(loanId);
      if (loan.status !== 'ACTIVE') {
        return { loanId, state: null, interest: 0, penalty: 0, tax: 0, journalNo: null };
      }
      const before = stateOf(loan);
      if (before.accruedThrough > toDay) {
        throw new ApiError(
          409,
          `Loan ${loan.loanNumber} is already accrued past that date; back-dated postings are not allowed.`,
        );
      }
      const result = accrue(before, compileTerms(parseTerms(loan.terms)), toDay);
      if (result.state.accruedThrough === before.accruedThrough) {
        return { loanId, state: before, interest: 0, penalty: 0, tax: 0, journalNo: null };
      }
      const tax = result.taxOnInterest + result.taxOnPenalty;
      let journalNo: string | null = null;
      if (result.interest + result.penalty + tax > 0) {
        const posted = await this.ledger.post({
          providerId: loan.providerId,
          loanId: loan.id,
          businessDay: toDay - 1,
          type: 'ACCRUAL',
          description:
            result.toDay - result.fromDay === 1
              ? `Accrual for ${loan.loanNumber}`
              : `Accrual for ${loan.loanNumber} (${result.toDay - result.fromDay} days)`,
          idempotencyKey: `ACCRUAL:${loan.id}:${result.fromDay}:${result.toDay}`,
          createdById: actor.id,
          lines: [
            { account: 'INTEREST_RECEIVABLE', debit: result.interest },
            { account: 'INTEREST_INCOME', credit: result.interest },
            { account: 'PENALTY_RECEIVABLE', debit: result.penalty },
            { account: 'PENALTY_INCOME', credit: result.penalty },
            { account: 'TAX_RECEIVABLE', debit: tax },
            { account: 'TAX_PAYABLE', credit: tax },
          ],
        });
        journalNo = posted.journalNo;
      }
      await this.loans.saveState(loan, before, result.state);
      return { loanId, state: result.state, interest: result.interest, penalty: result.penalty, tax, journalNo };
    });
  }

  /**
   * The nightly pass. Each loan is its own transaction: one loan whose terms
   * or accounts are broken is reported and skipped, it never stops the book.
   * Idempotent — a second run the same day finds nothing to do.
   */
  async accrueAll(options: { toDay?: Day; concurrency?: number } = {}): Promise<AccrualBatchResult> {
    const toDay = options.toDay ?? today();
    const concurrency = Math.max(1, Math.min(16, options.concurrency ?? 4));
    const result: AccrualBatchResult = {
      toDay,
      processed: 0,
      posted: 0,
      failed: 0,
      interest: 0,
      penalty: 0,
      tax: 0,
      errors: [],
      nplFlagged: 0,
    };
    let cursor: string | null = null;
    for (;;) {
      const page: string[] = await this.loans.dueForAccrual(toDay, cursor, 200);
      if (page.length === 0) break;
      cursor = page[page.length - 1]!;
      for (let i = 0; i < page.length; i += concurrency) {
        const slice = page.slice(i, i + concurrency);
        const outcomes = await Promise.allSettled(slice.map((id) => this.accrue(id, toDay)));
        outcomes.forEach((outcome, index) => {
          result.processed += 1;
          if (outcome.status === 'fulfilled') {
            if (outcome.value.journalNo) result.posted += 1;
            result.interest += outcome.value.interest;
            result.penalty += outcome.value.penalty;
            result.tax += outcome.value.tax;
          } else {
            result.failed += 1;
            const reason: unknown = outcome.reason;
            result.errors.push({
              loanId: slice[index]!,
              message: reason instanceof Error ? reason.message : 'Accrual failed.',
            });
          }
        });
      }
      if (page.length < 200) break;
    }
    result.nplFlagged = await this.loans.refreshNplFlags();
    return result;
  }

  refreshNplFlags(borrowerId?: string): Promise<number> {
    return this.loans.refreshNplFlags(borrowerId);
  }

  // ── Repayments ────────────────────────────────────────────────────────────

  repay(input: RepaymentInput): Promise<{ repayment: RepaymentRecord; allocation: PaymentAllocation; state: LoanState; loan: LoanRecord }> {
    return this.tx.run(async () => {
      if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
        throw new ApiError(400, 'Repayment amount must be positive.');
      }
      const valueDay = input.valueDay ?? today();
      await this.locks.acquire(lockNames.loan(input.loanId));
      const header = await this.find(input.loanId);
      if (header.status !== 'ACTIVE') {
        throw new ApiError(
          409,
          `Loan ${header.loanNumber} is ${header.status.toLowerCase().replace(/_/g, ' ')} and cannot take a repayment.`,
        );
      }
      // A teller or bank reference identifies one receipt.
      if (input.channel === 'MANUAL' && input.externalReference) {
        const clash = await this.repayments.manualReferenceClash(header.providerId, input.externalReference);
        if (clash) {
          throw new ApiError(409, `Reference ${input.externalReference} was already posted as ${clash}.`);
        }
      }
      // Charge everything owed to the value date first.
      await this.accrue(input.loanId, valueDay, input.actor);
      const loan = await this.find(input.loanId);
      const before = stateOf(loan);
      const { state: after, allocation } = applyPayment(before, input.amount);
      const receiptNo = await this.numbers.next('receipt');

      const journal = await this.ledger.post({
        providerId: loan.providerId,
        loanId: loan.id,
        businessDay: valueDay,
        type: 'REPAYMENT',
        description: `Repayment ${receiptNo} on ${loan.loanNumber}`,
        idempotencyKey: input.paymentIntentId ? `REPAYMENT:INTENT:${input.paymentIntentId}` : `REPAYMENT:${receiptNo}`,
        createdById: input.actor.id,
        lines: [
          { account: 'CASH', debit: input.amount, memo: `Received via ${input.channel}` },
          { account: 'PENALTY_RECEIVABLE', credit: allocation.penalty },
          { account: 'FEE_RECEIVABLE', credit: allocation.fee },
          { account: 'INTEREST_RECEIVABLE', credit: allocation.interest },
          { account: 'TAX_RECEIVABLE', credit: allocation.tax },
          { account: 'LOANS_RECEIVABLE', credit: allocation.principal },
          { account: 'BORROWER_CREDITS', credit: allocation.excess, memo: 'Overpayment' },
        ],
      });
      const repayment = await this.repayments.create({
        receiptNo,
        loanId: loan.id,
        amount: input.amount,
        valueDay,
        channel: input.channel,
        paymentIntentId: input.paymentIntentId ?? null,
        externalReference: input.externalReference ?? null,
        allocation,
        journalId: journal.id,
        createdById: input.actor.type === 'ADMIN' ? input.actor.id : null,
      });
      await this.loans.saveState(
        loan,
        before,
        after,
        after.status === 'PAID_OFF'
          ? { closedAt: new Date(), repaymentBehavior: repaymentBehavior(after, valueDay) }
          : {},
      );
      await this.loans.refreshNplFlags(loan.borrowerId);
      this.record(input.actor, 'REPAYMENT_POSTED', loan.id, {
        receiptNo,
        loanNumber: loan.loanNumber,
        amount: centsToDecimal(input.amount),
        channel: input.channel,
        allocation: {
          penalty: allocation.penalty,
          fee: allocation.fee,
          interest: allocation.interest,
          tax: allocation.tax,
          principal: allocation.principal,
          excess: allocation.excess,
        },
        paidOff: after.status === 'PAID_OFF',
      });
      return { repayment, allocation, state: after, loan };
    });
  }

  async findRepayment(id: string): Promise<RepaymentRecord> {
    const repayment = await this.repayments.find(id);
    if (!repayment) throw new ApiError(404, 'Repayment not found.');
    return repayment;
  }

  /** Undoes a repayment: the loan owes that money again, and a reversing journal is posted. */
  reverseRepayment(repaymentId: string, reason: string, actor: LendingActor): Promise<{ journal: PostedJournal }> {
    return this.tx.run(async () => {
      const header = await this.findRepayment(repaymentId);
      await this.locks.acquire(lockNames.loan(header.loanId));
      const repayment = await this.findRepayment(repaymentId);
      if (repayment.status !== 'POSTED') throw new ApiError(409, 'This repayment has already been reversed.');
      const loan = await this.find(repayment.loanId);
      const before = stateOf(loan);
      let after: LoanState;
      try {
        after = reversePayment(before, repayment.allocation);
      } catch (error) {
        throw new ApiError(409, error instanceof Error ? error.message : 'The repayment cannot be reversed.');
      }
      const journal = await this.ledger.reverse(repayment.journalId, {
        businessDay: Math.max(today(), repayment.valueDay),
        description: `Reversal of ${repayment.receiptNo}: ${reason}`.slice(0, 500),
        createdById: actor.id,
        idempotencyKey: `REVERSAL:REPAYMENT:${repayment.id}`,
      });
      await this.loans.saveState(
        loan,
        before,
        after,
        after.status === 'ACTIVE' ? { closedAt: null, repaymentBehavior: null } : {},
      );
      await this.repayments.markReversed(repayment.id, journal.id, reason);
      await this.loans.refreshNplFlags(loan.borrowerId);
      this.record(actor, 'REPAYMENT_REVERSED', loan.id, {
        receiptNo: repayment.receiptNo,
        journalNo: journal.journalNo,
        reason,
      });
      return { journal };
    });
  }

  // ── Write-off and refunds ─────────────────────────────────────────────────

  /**
   * Interest is brought up to date, then everything outstanding is removed
   * from the books and the loan is closed. Only an active loan.
   */
  writeOff(loanId: string, reason: string, actor: LendingActor): Promise<{ journal: PostedJournal; amounts: WriteOffAmounts }> {
    return this.tx.run(async () => {
      await this.locks.acquire(lockNames.loan(loanId));
      const header = await this.find(loanId);
      if (header.status !== 'ACTIVE') throw new ApiError(409, 'Only an active loan can be written off.');
      const businessDay = today();
      await this.accrue(loanId, businessDay, actor);
      const loan = await this.find(loanId);
      const before = stateOf(loan);
      const { state: after, amounts } = writeOff(before);
      const journal = await this.ledger.post({
        providerId: loan.providerId,
        loanId: loan.id,
        businessDay,
        type: 'WRITE_OFF',
        description: `Write-off of ${loan.loanNumber}: ${reason}`.slice(0, 500),
        idempotencyKey: `WRITE_OFF:${loan.id}`,
        createdById: actor.id,
        lines: [
          { account: 'WRITE_OFF_EXPENSE', debit: amounts.principal, memo: 'Principal written off' },
          { account: 'LOANS_RECEIVABLE', credit: amounts.principal },
          { account: 'INTEREST_INCOME', debit: amounts.interest, memo: 'Unpaid interest reversed' },
          { account: 'INTEREST_RECEIVABLE', credit: amounts.interest },
          { account: 'FEE_INCOME', debit: amounts.fee, memo: 'Unpaid fee reversed' },
          { account: 'FEE_RECEIVABLE', credit: amounts.fee },
          { account: 'PENALTY_INCOME', debit: amounts.penalty, memo: 'Unpaid penalty reversed' },
          { account: 'PENALTY_RECEIVABLE', credit: amounts.penalty },
          { account: 'TAX_PAYABLE', debit: amounts.tax, memo: 'Uncollected tax reversed' },
          { account: 'TAX_RECEIVABLE', credit: amounts.tax },
        ],
      });
      await this.loans.saveState(loan, before, after, { closedAt: new Date() });
      await this.loans.refreshNplFlags(loan.borrowerId);
      this.record(actor, 'LOAN_WRITTEN_OFF', loan.id, {
        loanNumber: loan.loanNumber,
        journalNo: journal.journalNo,
        reason,
        amounts,
      });
      return { journal, amounts };
    });
  }

  /** Pays an overpayment back out of the provider's cash. */
  refund(loanId: string, amount: Cents, reference: string, actor: LendingActor): Promise<PostedJournal> {
    return this.tx.run(async () => {
      await this.locks.acquire(lockNames.loan(loanId));
      const loan = await this.find(loanId);
      if (amount <= 0 || amount > loan.creditBalance) {
        throw new ApiError(409, 'The refund is more than the overpayment held for this loan.');
      }
      const journal = await this.ledger.post({
        providerId: loan.providerId,
        loanId: loan.id,
        businessDay: today(),
        type: 'REFUND',
        description: `Overpayment refund on ${loan.loanNumber} (${reference})`.slice(0, 500),
        idempotencyKey: `REFUND:${loan.id}:${reference}`,
        createdById: actor.id,
        lines: [
          { account: 'BORROWER_CREDITS', debit: amount },
          { account: 'CASH', credit: amount },
        ],
      });
      if (journal.duplicate) throw new ApiError(409, `Reference ${reference} has already been refunded on this loan.`);
      await this.loans.adjustCredit(loan.id, -amount);
      this.record(actor, 'OVERPAYMENT_REFUNDED', loan.id, {
        amount: centsToDecimal(amount),
        reference,
        journalNo: journal.journalNo,
      });
      return journal;
    });
  }
}
