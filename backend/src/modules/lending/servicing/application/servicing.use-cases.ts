import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { dayToIso, formatDay, formatDayEthiopic, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney, type Cents } from '#modules/lending/domain/money.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  PAYMENT_GATEWAY,
  type PaymentGateway,
} from '#modules/lending/kernel/application/ports/payment-gateway.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import type { LoanRecord } from '../domain/loan.js';
import { amountDueBy, buildLoanView } from '../domain/loan-view.js';
import { LoanBook } from './loan-book.service.js';
import { RepaymentEvidence } from './repayment-evidence.service.js';
import { WalletPayments } from './wallet-payments.service.js';
import {
  SERVICING_QUERIES,
  type LoanFilter,
  type ServicingQueries,
} from './ports/servicing-queries.port.js';

/** The days a payment recorded now may be dated. */
export interface PaymentDate {
  owed: Cents | null;
  earliest: string;
  /** What keeps it from being earlier: the loan's payout, its last payment (or a reversal of one), or the setting. */
  earliestReason: 'PAYOUT' | 'LAST_PAYMENT' | 'SETTING';
  latest: string;
}

/**
 * Loans and repayments as staff see them (provider staff: their provider's
 * only; branch staff: their branches'), and the daily due-date reminders.
 */
@Injectable()
export class ServicingUseCases {
  constructor(
    @Inject(SERVICING_QUERIES) private readonly queries: ServicingQueries,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly book: LoanBook,
    private readonly payments: WalletPayments,
    private readonly evidence: RepaymentEvidence,
    private readonly settings: LendingSettings,
    private readonly access: StaffAccess,
  ) {}

  async loans(
    principal: Principal,
    filter: Omit<LoanFilter, 'providerId' | 'branches'> & { providerId?: string },
    page: number,
    pageSize: number,
  ) {
    const { providerId, branches } = await this.access.scopeOf(principal);
    return this.queries.loans(
      { ...filter, providerId: providerId ?? filter.providerId ?? null, branches },
      page,
      pageSize,
    );
  }

  /** A loan with today's position, repayments, disbursement attempts and journals. */
  async loan(principal: Principal, id: string) {
    const loan = await this.loanFor(principal, id);
    const context = await this.queries.loanContext(loan);
    const evidence = await this.evidence.forRepayments(context.repayments.map((r) => r.id));
    return {
      loan,
      evidence,
      view: buildLoanView(loan, { productName: context.productName, providerName: context.providerName }),
      context,
    };
  }

  async loanFor(principal: Principal, id: string) {
    const loan = await this.book.find(id);
    await this.access.assertRecord(principal, loan, 'Loan');
    return loan;
  }

  /**
   * For the form that records a payment: what the loan owed on the day (null
   * for a day it takes no payment), the days it may carry, and what limits them.
   */
  async paymentDate(principal: Principal, id: string, day: Day): Promise<PaymentDate> {
    const loan = await this.loanFor(principal, id);
    this.assertActive(loan.status, 'Only an active loan can take a repayment.');
    const now = today();
    if (day > now) throw new ApiError(400, 'A payment cannot be dated in the future.', 'date');
    const lastMovement = await this.book.earliestPaymentDay(id);
    const furthest = now - (await this.settings.maxBackdateDays());
    const earliest = Math.min(now, Math.max(lastMovement, furthest));
    const payout = loan.disbursementDay ?? lastMovement;
    return {
      owed: day < earliest ? null : (await this.book.owedOn(id, day)).owed,
      earliest: dayToIso(earliest),
      earliestReason: lastMovement < furthest ? 'SETTING' : lastMovement > payout ? 'LAST_PAYMENT' : 'PAYOUT',
      latest: dayToIso(now),
    };
  }

  async unbookedPayments(
    principal: Principal,
    filter: { status?: string; search?: string },
    page: number,
    pageSize: number,
  ) {
    return this.payments.unbooked({ ...filter, ...(await this.access.scopeOf(principal)) }, page, pageSize);
  }

  async repaymentFor(principal: Principal, id: string) {
    const repayment = await this.book.findRepayment(id);
    const loan = await this.book.find(repayment.loanId);
    await this.access.assertRecord(principal, loan, 'Repayment');
    return { repayment, loan };
  }

  async repayments(
    principal: Principal,
    filter: { from: Day; to: Day; channel?: string; status?: string },
    page: number,
    pageSize: number,
  ) {
    const result = await this.queries.repayments(
      { ...filter, ...(await this.access.scopeOf(principal)) },
      page,
      pageSize,
    );
    return {
      ...result,
      // Without a recorded account: where the provider's repayments are collected now.
      rows: result.rows.map((r) => ({
        ...r,
        creditAccount: r.creditAccount ?? this.gateway.collectionAccountFor(null),
      })),
    };
  }

  /** Reminders a few days before an installment falls due. Once per business day. */
  async sendDueReminders(day: Day): Promise<number> {
    const [daysBefore, enabled, currency] = await Promise.all([
      this.settings.reminderDaysBefore(),
      this.settings.notificationsEnabled(),
      this.settings.currency(),
    ]);
    if (daysBefore <= 0 || !enabled) return 0;
    // Switched off under Notifications: skip the batch rather than log thousands of skips.
    if (!(await this.notifier.isTemplateActive('DUE_REMINDER'))) return 0;
    const target = day + daysBefore;
    const dues = await this.queries.dueOn(target);
    const loans = await this.loansById(dues.map((d) => d.loanId));
    let sent = 0;
    for (const due of dues) {
      // Everything that must be paid by the due day, charges included: payments
      // clear charges before principal, so principal alone would leave it short.
      const amount = this.reminderAmount(loans.get(due.loanId), target, day) ?? due.due;
      if (amount <= 0) continue;
      // Not asked to pay while the bank checks the money arrived: repayments are refused until then.
      if (await this.book.payoutUnconfirmed(due.loanId)) continue;
      const outcome = await this.notifier.notify({
        phone: due.phone,
        template: 'DUE_REMINDER',
        vars: { amount: formatMoney(amount, currency), dueDate: formatDay(target), loanNumber: due.loanNumber },
        varsAm: { dueDate: formatDayEthiopic(target) },
        entity: 'Loan',
        entityId: due.loanId,
        providerId: due.providerId,
      });
      if (outcome === 'SENT') sent += 1;
    }
    return sent;
  }

  /**
   * The day after an installment fell due unpaid, the borrower is told it is
   * overdue and what clears it: everything due by today, the overdue principal
   * and every charge so far (the first day's penalty among them, as the day's
   * accrual has run). Once per installment: only those due yesterday. Run once
   * per business day, after the accrual.
   */
  async sendOverdueNotices(day: Day): Promise<number> {
    const [enabled, currency] = await Promise.all([
      this.settings.notificationsEnabled(),
      this.settings.currency(),
    ]);
    if (!enabled) return 0;
    if (!(await this.notifier.isTemplateActive('INSTALLMENT_OVERDUE'))) return 0;
    const dueDay = day - 1;
    const overdue = await this.queries.dueOn(dueDay);
    const loans = await this.loansById(overdue.map((d) => d.loanId));
    const told = new Set<string>();
    let sent = 0;
    for (const item of overdue) {
      if (told.has(item.loanId)) continue;
      told.add(item.loanId);
      const amount = this.overdueAmount(loans.get(item.loanId), day) ?? item.due;
      if (amount <= 0) continue;
      // Nothing is asked while the bank checks the money arrived: repayments are refused until then.
      if (await this.book.payoutUnconfirmed(item.loanId)) continue;
      const outcome = await this.notifier.notify({
        phone: item.phone,
        template: 'INSTALLMENT_OVERDUE',
        vars: { amount: formatMoney(amount, currency), dueDate: formatDay(dueDay), loanNumber: item.loanNumber },
        varsAm: { dueDate: formatDayEthiopic(dueDay) },
        entity: 'Loan',
        entityId: item.loanId,
        providerId: item.providerId,
      });
      if (outcome === 'SENT') sent += 1;
    }
    return sent;
  }

  /** What clears the arrears today, as the app's "due now"; null when it cannot be worked out. */
  private overdueAmount(loan: LoanRecord | undefined, day: Day): number | null {
    if (!loan) return null;
    try {
      return amountDueBy(loan, day, day)?.today ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The loans behind a batch of reminders, read in a few queries rather than
   * one per loan. A failed read leaves the map empty, so each reminder falls
   * back to the installment's principal instead of the whole batch failing.
   */
  private async loansById(ids: readonly string[]): Promise<Map<string, LoanRecord>> {
    try {
      return new Map((await this.book.findMany(ids)).map((loan) => [loan.id, loan]));
    } catch {
      return new Map();
    }
  }

  /** The reminder's amount; null (fall back to the installment's principal) when it cannot be worked out. */
  private reminderAmount(loan: LoanRecord | undefined, target: Day, day: Day): number | null {
    if (!loan) return null;
    try {
      return amountDueBy(loan, target, day)?.total ?? null;
    } catch {
      return null;
    }
  }

  assertActive(status: string, message: string): void {
    if (status !== 'ACTIVE') throw new ApiError(409, message);
  }
}
