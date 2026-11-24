import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { formatDay, formatDayEthiopic, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney } from '#modules/lending/domain/money.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  PAYMENT_GATEWAY,
  type PaymentGateway,
} from '#modules/lending/kernel/application/ports/payment-gateway.port.js';
import { assertProviderAccess, providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import { amountDueBy, buildLoanView } from '../domain/loan-view.js';
import { LoanBook } from './loan-book.service.js';
import {
  SERVICING_QUERIES,
  type LoanFilter,
  type ServicingQueries,
} from './ports/servicing-queries.port.js';

/**
 * Loans and repayments as staff see them (provider staff: their provider's
 * only), and the daily due-date reminders.
 */
@Injectable()
export class ServicingUseCases {
  constructor(
    @Inject(SERVICING_QUERIES) private readonly queries: ServicingQueries,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly book: LoanBook,
    private readonly settings: LendingSettings,
  ) {}

  loans(principal: Principal, filter: Omit<LoanFilter, 'providerId'> & { providerId?: string }, page: number, pageSize: number) {
    const scope = providerScopeOf(principal);
    return this.queries.loans({ ...filter, providerId: scope ?? filter.providerId ?? null }, page, pageSize);
  }

  /** A loan with today's position, repayments, disbursement attempts and journals. */
  async loan(principal: Principal, id: string) {
    const loan = await this.book.find(id);
    assertProviderAccess(principal, loan.providerId, 'Loan');
    const context = await this.queries.loanContext(loan);
    return {
      loan,
      view: buildLoanView(loan, { productName: context.productName, providerName: context.providerName }),
      context,
    };
  }

  async loanFor(principal: Principal, id: string) {
    const loan = await this.book.find(id);
    assertProviderAccess(principal, loan.providerId, 'Loan');
    return loan;
  }

  async repaymentFor(principal: Principal, id: string) {
    const repayment = await this.book.findRepayment(id);
    const loan = await this.book.find(repayment.loanId);
    assertProviderAccess(principal, loan.providerId, 'Repayment');
    return { repayment, loan };
  }

  async repayments(
    principal: Principal,
    filter: { from: Day; to: Day; channel?: string; status?: string },
    page: number,
    pageSize: number,
  ) {
    const result = await this.queries.repayments(
      { ...filter, providerId: providerScopeOf(principal) },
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
    let sent = 0;
    for (const due of await this.queries.dueOn(target)) {
      // Everything that must be paid by the due day, charges included: payments
      // clear charges before principal, so principal alone would leave it short.
      const amount = (await this.amountDueBy(due.loanId, target, day)) ?? due.due;
      if (amount <= 0) continue;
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

/** The reminder's amount; null (fall back to principal) if the loan cannot be read. */
  private async amountDueBy(loanId: string, target: Day, day: Day): Promise<number | null> {
    try {
      return amountDueBy(await this.book.find(loanId), target, day)?.total ?? null;
    } catch {
      return null;
    }
  }

    assertActive(status: string, message: string): void {
    if (status !== 'ACTIVE') throw new ApiError(409, message);
  }
}
