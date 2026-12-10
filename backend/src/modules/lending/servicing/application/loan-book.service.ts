import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import {
  backdatePayment,
  BackdatingError,
  chargeAgain,
  earliestValueDay,
  isNothing,
  replayLoan,
  type GiveBack,
  type LoanEvent,
} from '#modules/lending/domain/backdating.js';
import { setAsideLines } from '#modules/lending/domain/accounting/collections.js';
import { dayFromInstant, dayToIso, today, type Day } from '#modules/lending/domain/business-date.js';
import {
  accrue,
  applyPayment,
  repaymentBehavior,
  reversePayment,
  totalOutstanding,
  writeOff,
  type LoanState,
  type PaymentAllocation,
  type WriteOffAmounts,
} from '#modules/lending/domain/engine.js';
import { ApiError, ReferenceTakenError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, formatMoney, type Cents } from '#modules/lending/domain/money.js';
import { normalizeReference } from '#modules/lending/domain/payment-reference.js';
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
  /** Manual receipts: how the money came in, and the maker's note. */
  paymentSource?: string | null;
  note?: string | null;
  actor: LendingActor;
  /** The day the money was paid (default today). Earlier than today, the charges since are given back. */
  valueDay?: Day;
  /**
   * Refuse an amount above what the loan owes, instead of holding the rest as
   * the borrower's: for money somebody types in. Money a wallet has already
   * paid is never refused.
   */
  refuseExcess?: boolean;
}

/** The journal that sets aside the income a receipt collected. */
const setAsideKey = (receiptNo: string): string => `COLLECTED:${receiptNo}`;

/** A loan's history in the order it happened, for working it out again. */
export function eventsOf(history: readonly RepaymentRecord[]): LoanEvent[] {
  const events: Array<{ day: Day; at: number; event: LoanEvent }> = [];
  for (const r of history) {
    events.push({
      day: r.valueDay,
      at: r.receivedAt.getTime(),
      event: { kind: 'PAYMENT', day: r.valueDay, amount: r.amount },
    });
    if (r.status === 'REVERSED' && r.reversedAt) {
      const day = dayFromInstant(r.reversedAt);
      events.push({
        day,
        at: r.reversedAt.getTime(),
        event: { kind: 'REVERSAL', day, allocation: r.allocation, giveBack: r.giveBack },
      });
    }
  }
  return events.sort((a, b) => a.day - b.day || a.at - b.at).map((e) => e.event);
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

  /** The loan's payout is not confirmed by core banking and is being reconciled. */
  payoutUnconfirmed(loanId: string): Promise<boolean> {
    return this.loans.payoutUnconfirmed(loanId);
  }

  /**
   * Refuses a repayment staff record while the loan's payout is being
   * reconciled: the reconciliation says first whether the money arrived.
   */
  async assertPayoutSettled(loanId: string): Promise<void> {
    if (await this.payoutUnconfirmed(loanId)) {
      throw new ApiError(
        409,
        'Core banking has not confirmed this loan’s payout. Reconcile it on the Disbursements page before recording a repayment.',
      );
    }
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
    }, RETRY_DEADLOCKS);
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
      const postingDay = today();
      const valueDay = input.valueDay ?? postingDay;
      if (valueDay > postingDay) throw new ApiError(400, 'A payment cannot be dated in the future.', 'paidOn');
      await this.locks.acquire(lockNames.loan(input.loanId));
      const header = await this.find(input.loanId);
      // One reference is one sum of money, whichever channel recorded it first:
      // asked before anything else, so a late confirmation of money already
      // recorded by hand is recognised even when it paid the loan off.
      const reference = normalizeReference(input.externalReference);
      if (reference) {
        await this.locks.acquire(lockNames.reference(reference));
        const clash = await this.repayments.referenceClash(header.providerId, reference, input.paymentIntentId);
        if (clash) throw new ReferenceTakenError(reference, clash);
      }
      if (header.status !== 'ACTIVE') {
        throw new ApiError(
          409,
          `Loan ${header.loanNumber} is ${header.status.toLowerCase().replace(/_/g, ' ')} and cannot take a repayment.`,
        );
      }

      let loan = header;
      let before = stateOf(header);
      let after: LoanState;
      let allocation: PaymentAllocation;
      let giveBack: GiveBack | null = null;
      if (valueDay < before.accruedThrough) {
        ({ after, allocation, giveBack } = await this.backdate(loan, before, valueDay, input.amount));
      } else {
        // Charge everything owed to the value date first.
        await this.accrue(input.loanId, valueDay, input.actor);
        loan = await this.find(input.loanId);
        before = stateOf(loan);
        ({ state: after, allocation } = applyPayment(before, input.amount));
      }
      if (input.refuseExcess && allocation.excess > 0) {
        const owed = formatMoney(input.amount - allocation.excess);
        const day = valueDay < postingDay ? ` on ${dayToIso(valueDay)}` : '';
        throw new ApiError(
          409,
          `Loan ${loan.loanNumber} owes ${owed}${day}, less than this repayment of ${formatMoney(input.amount)}. Nothing was recorded: record the right amount again.`,
          'amount',
        );
      }
      const receiptNo = await this.numbers.next('receipt');
      const dated = valueDay < postingDay ? `, paid on ${dayToIso(valueDay)}` : '';

      // Posted today, whatever the value date: past days stay as they were reported.
      const giveBackJournal =
        giveBack && !isNothing(giveBack)
          ? await this.ledger.post({
              providerId: loan.providerId,
              loanId: loan.id,
              businessDay: postingDay,
              type: 'ADJUSTMENT',
              description: `Charges given back on ${loan.loanNumber} for ${receiptNo}${dated}`,
              idempotencyKey: `GIVE_BACK:${receiptNo}`,
              createdById: input.actor.id,
              lines: [
                { account: 'INTEREST_INCOME', debit: giveBack.interest, memo: 'Charged after the payment date' },
                { account: 'INTEREST_RECEIVABLE', credit: giveBack.interest },
                { account: 'PENALTY_INCOME', debit: giveBack.penalty, memo: 'Charged after the payment date' },
                { account: 'PENALTY_RECEIVABLE', credit: giveBack.penalty },
                { account: 'TAX_PAYABLE', debit: giveBack.tax, memo: 'Tax on those charges' },
                { account: 'TAX_RECEIVABLE', credit: giveBack.tax },
              ],
            })
          : null;
      const journal = await this.ledger.post({
        providerId: loan.providerId,
        loanId: loan.id,
        businessDay: postingDay,
        type: 'REPAYMENT',
        description: `Repayment ${receiptNo} on ${loan.loanNumber}${dated}`,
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
      const setAside = setAsideLines(allocation);
      if (setAside) {
        await this.ledger.post({
          providerId: loan.providerId,
          loanId: loan.id,
          businessDay: postingDay,
          type: 'COLLECTION',
          description: `Income collected by ${receiptNo} on ${loan.loanNumber}`,
          idempotencyKey: setAsideKey(receiptNo),
          createdById: input.actor.id,
          lines: setAside,
        });
      }
      const repayment = await this.repayments.create({
        receiptNo,
        loanId: loan.id,
        amount: input.amount,
        valueDay,
        channel: input.channel,
        paymentIntentId: input.paymentIntentId ?? null,
        externalReference: input.externalReference ?? null,
        paymentSource: input.paymentSource ?? null,
        note: input.note ?? null,
        allocation,
        journalId: journal.id,
        giveBack: giveBackJournal ? giveBack : null,
        giveBackJournalId: giveBackJournal?.id ?? null,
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
        ...(reference ? { reference } : {}),
        ...(valueDay < postingDay ? { paidOn: dayToIso(valueDay) } : {}),
        ...(giveBackJournal ? { giveBack, giveBackJournalNo: giveBackJournal.journalNo } : {}),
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
    }, RETRY_DEADLOCKS);
  }

  /** A payment dated before the loan was last accrued, worked out as if recorded on its own day. */
  private async backdate(loan: LoanRecord, before: LoanState, valueDay: Day, amount: Cents) {
    const history = await this.repayments.forLoan(loan.id);
    try {
      return backdatePayment(before, compileTerms(parseTerms(loan.terms)), eventsOf(history), valueDay, amount);
    } catch (error) {
      if (error instanceof BackdatingError) throw new ApiError(409, error.message, 'paidOn');
      throw error;
    }
  }

  /** Throws when the reference is already on a receipt (asked before a request is sent for approval). */
  async assertReferenceFree(providerId: string, reference: string): Promise<void> {
    const key = normalizeReference(reference);
    const clash = key ? await this.repayments.referenceClash(providerId, key) : null;
    if (clash) throw new ReferenceTakenError(key, clash);
  }

  /** What a payment made on an earlier day would give back, for the checker. Null when it cannot be back-dated. */
  async previewGiveBack(loanId: string, amount: Cents, valueDay: Day): Promise<GiveBack | null> {
    const loan = await this.find(loanId);
    if (loan.status !== 'ACTIVE') return null;
    const before = stateOf(loan);
    if (valueDay >= before.accruedThrough) return null;
    try {
      return (await this.backdate(loan, before, valueDay, amount)).giveBack;
    } catch {
      return null;
    }
  }

  /** The earliest day a payment on this loan can carry (its last movement), for messages. */
  async earliestPaymentDay(loanId: string): Promise<Day> {
    const loan = await this.find(loanId);
    return earliestValueDay(stateOf(loan), eventsOf(await this.repayments.forLoan(loan.id)));
  }

  /** What a loan owes today, or owed at the start of an earlier day, for the form that records a payment made then. */
  async owedOn(loanId: string, day: Day): Promise<{ owed: Cents; earliest: Day }> {
    const loan = await this.find(loanId);
    const state = stateOf(loan);
    const terms = compileTerms(parseTerms(loan.terms));
    const events = eventsOf(await this.repayments.forLoan(loan.id));
    const earliest = earliestValueDay(state, events);
    // As when it is posted: only a payment dated before today is held to the loan's last movement.
    if (day < earliest && day < today()) {
      throw new ApiError(409, `The earliest date a payment on this loan can carry is ${dayToIso(earliest)}.`, 'paidOn');
    }
    const then =
      day < state.accruedThrough
        ? replayLoan(terms, state.disbursementDay, events, day)
        : accrue(state, terms, day).state;
    return { owed: totalOutstanding(then), earliest };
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
      // The days before today are charged on what was owed then, payment
      // included, whether or not the nightly run has reached them yet; the
      // loan owes the money again from today. (Charged after the reversal, they
      // would fall on the restored balance — and the loan's history, worked
      // out again for a payment dated back, would no longer lead to it.)
      const day = today();
      const current = await this.find(repayment.loanId);
      if (current.status === 'ACTIVE' && current.accruedThrough !== null && current.accruedThrough < day) {
        await this.accrue(current.id, day, actor);
      }
      const loan = await this.find(repayment.loanId);
      const before = stateOf(loan);
      let after: LoanState;
      try {
        after = reversePayment(before, repayment.allocation);
      } catch (error) {
        throw new ApiError(409, error instanceof Error ? error.message : 'The repayment cannot be reversed.');
      }
      // The payment was not one: the charges given back with it are owed again.
      if (repayment.giveBack && repayment.giveBackJournalId) {
        after = chargeAgain(after, repayment.giveBack);
        await this.ledger.reverse(repayment.giveBackJournalId, {
          businessDay: Math.max(today(), repayment.valueDay),
          description: `Charges of ${repayment.receiptNo} owed again: ${reason}`.slice(0, 500),
          createdById: actor.id,
          idempotencyKey: `REVERSAL:GIVE_BACK:${repayment.id}`,
        });
      }
      // The income it collected was not collected either. Receipts from before
      // the transfer register have none set aside.
      const setAside = await this.ledger.find(setAsideKey(repayment.receiptNo));
      if (setAside) {
        await this.ledger.reverse(setAside, {
          businessDay: Math.max(today(), repayment.valueDay),
          description: `Income of ${repayment.receiptNo} not collected: ${reason}`.slice(0, 500),
          createdById: actor.id,
          idempotencyKey: `REVERSAL:${setAsideKey(repayment.receiptNo)}`,
        });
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
    }, RETRY_DEADLOCKS);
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
    }, RETRY_DEADLOCKS);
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
    }, RETRY_DEADLOCKS);
  }
}
