import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { formatDay, formatDayEthiopic } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { smsAccount } from '#modules/lending/domain/format.js';
import { centsToDecimal, formatAmount } from '#modules/lending/domain/money.js';
import { SYSTEM_ACTOR, type LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_CORE_BANKING,
  type LendingCoreBanking,
} from '#modules/lending/kernel/application/ports/lending-core-banking.port.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { isConfined } from '#modules/lending/kernel/application/staff-scope.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import {
  STAFF_ALERTS,
  type StaffAlerts,
} from '#modules/lending/kernel/application/ports/staff-alerts.port.js';
import { LOANS, type LoanRepository } from '#modules/lending/servicing/application/ports/loan.repository.js';
import {
  DISBURSEMENT_ATTEMPTS,
  type AttemptOutcome,
  type DisbursementAttemptRecord,
  type DisbursementAttemptRepository,
} from './ports/disbursement-attempt.repository.js';
import { LoanOrigination } from './loan-origination.service.js';

export type DisbursementRunStatus = 'QUEUED' | 'SUCCEEDED' | 'UNCONFIRMED' | 'FAILED' | 'UNKNOWN' | 'SKIPPED';

export interface QueueRunResult {
  markedUnknown: number;
  /** Requests interrupted mid-call, booked until reconciliation. */
  bookedUnconfirmed: number;
  attempted: number;
  results: Record<string, number>;
  paused: boolean;
}

/** What core banking answered, in a few words, for the staff e-mail. */
const bankSaid = (outcome: AttemptOutcome): string =>
  outcome.errorMessage?.trim() ||
  (outcome.httpStatus ? `HTTP ${outcome.httpStatus}.` : 'No clear answer.');

/** A request stuck in SENT this long was interrupted mid-call; its outcome is unknown. */
const STALE_SENT_MS = 10 * 60_000;
const INTERRUPTED = 'The request was interrupted before core banking answered. Check the transfer before resolving.';

/**
 * Sending a loan's money through core banking and booking the result. Runs
 * on the server straight after the loan is created, and from the maintenance
 * pass for anything queued — never from the borrower's browser. The attempt is
 * claimed PENDING → SENT before the call, so two workers never send twice.
 *
 * A payout core banking does not confirm (refused, or no clear answer) may
 * still have paid the borrower: by default (Settings → lending) the loan is
 * booked anyway and waits on the Disbursements page for reconciliation, which
 * confirms the payout or reverses the loan. Only a request that provably never
 * left the platform cancels the loan at once.
 */
@Injectable()
export class Disbursements {
  private readonly logger = new Logger('Disbursements');

  constructor(
    @Inject(DISBURSEMENT_ATTEMPTS) private readonly attempts: DisbursementAttemptRepository,
    @Inject(LOANS) private readonly loans: LoanRepository,
    @Inject(LENDING_CORE_BANKING) private readonly coreBanking: LendingCoreBanking,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(STAFF_ALERTS) private readonly staffAlerts: StaffAlerts,
    private readonly origination: LoanOrigination,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
  ) {}

  async execute(loanId: string, actor: LendingActor = SYSTEM_ACTOR): Promise<DisbursementRunStatus> {
    if (!(await this.settings.disbursementsEnabled())) return 'QUEUED';
    const attempt = await this.attempts.latestPending(loanId);
    const loan = await this.loans.find(loanId);
    if (!attempt || !loan || loan.status !== 'PENDING_DISBURSEMENT') return 'SKIPPED';
    if (!(await this.attempts.claim(attempt.id))) return 'SKIPPED';

    const result = await this.coreBanking.disburse({
      requestId: attempt.requestId,
      creditAccount: attempt.creditAccount,
      amount: centsToDecimal(attempt.amount),
      providerCode: attempt.providerCode,
      loanNumber: loan.loanNumber,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      actorType: 'EXTERNAL',
      action: `CBS_DISBURSEMENT_${result.outcome}`,
      entity: 'Loan',
      entityId: loanId,
      details: {
        loanNumber: loan.loanNumber,
        requestId: attempt.requestId,
        httpStatus: result.httpStatus,
        reference: result.reference,
        error: result.errorMessage,
      },
    });
    const outcome = {
      reference: result.reference,
      httpStatus: result.httpStatus,
      responseBody: result.responseBody,
      errorMessage: result.errorMessage,
    };
    const phone = (await this.directory.loan(loanId))?.borrowerPhone;

    if (result.outcome === 'SUCCEEDED') {
      try {
        const booked = await this.origination.confirm(attempt.id, outcome, actor);
        const firstDue = [...booked.installments].sort((a, b) => a.number - b.number)[0];
        if (phone) {
          void this.notifier.notify({
            phone,
            template: 'LOAN_DISBURSED',
            vars: {
              amount: formatAmount(centsToDecimal(attempt.amount), await this.settings.currency()),
              account: smsAccount(attempt.creditAccount),
              loanNumber: loan.loanNumber,
              dueDate: firstDue ? formatDay(firstDue.dueDay) : '',
            },
            varsAm: { dueDate: firstDue ? formatDayEthiopic(firstDue.dueDay) : '' },
            entity: 'Loan',
            entityId: loanId,
          });
        }
        return 'SUCCEEDED';
      } catch (error) {
        // The money has left core banking but could not be booked: never retried
        // automatically, never forgotten — parked for an operator with the reference.
        this.logger.error({ err: error, loanId }, 'Confirmed by core banking but booking failed');
        const said = `Core banking confirmed the transfer but it could not be booked: ${
          error instanceof Error ? error.message : 'unknown error'
        }`;
        await this.attempts.markUnknown(attempt.id, { ...outcome, errorMessage: said });
        await this.alertStaff('PAYOUT_UNKNOWN', attempt, loanId, said);
        return 'UNKNOWN';
      }
    }
    // Refused, or no clear answer: the money may still have arrived.
    const neverSent = result.outcome === 'FAILED' && result.sent === false;
    if (!neverSent && (await this.settings.bookUnconfirmedPayouts())) {
      return this.bookUnconfirmed(attempt, loan, outcome, actor);
    }
    if (result.outcome === 'FAILED') {
      await this.origination.fail(attempt.id, outcome, actor);
      if (phone) {
        void this.notifier.notify({
          phone,
          template: 'DISBURSEMENT_FAILED',
          vars: { loanNumber: loan.loanNumber, account: smsAccount(attempt.creditAccount) },
          entity: 'Loan',
          entityId: loanId,
        });
      }
      return 'FAILED';
    }
    await this.attempts.markUnknown(attempt.id, outcome);
    await this.alertStaff('PAYOUT_UNKNOWN', attempt, loanId, bankSaid(outcome));
    return 'UNKNOWN';
  }

  /**
   * Books a loan whose payout core banking did not confirm, and tells the
   * borrower the bank is checking. If even booking fails, the attempt waits as
   * unknown for an operator: never retried, never forgotten.
   */
  private async bookUnconfirmed(
    attempt: DisbursementAttemptRecord,
    loan: { id: string; loanNumber: string },
    outcome: AttemptOutcome,
    actor: LendingActor,
  ): Promise<DisbursementRunStatus> {
    try {
      await this.origination.bookUnconfirmed(attempt.id, outcome, actor);
    } catch (error) {
      this.logger.error({ err: error, loanId: loan.id }, 'Payout not confirmed and the loan could not be booked');
      const said = `${outcome.errorMessage ?? 'Core banking did not confirm the payout'} — and the loan could not be booked: ${
        error instanceof Error ? error.message : 'unknown error'
      }`;
      await this.attempts.markUnknown(attempt.id, { ...outcome, errorMessage: said });
      await this.alertStaff('PAYOUT_UNKNOWN', attempt, loan.id, said);
      return 'UNKNOWN';
    }
    await this.alertStaff('PAYOUT_UNCONFIRMED', attempt, loan.id, bankSaid(outcome));
    const phone = (await this.directory.loan(loan.id))?.borrowerPhone;
    if (phone) {
      void this.notifier.notify({
        phone,
        template: 'DISBURSEMENT_UNCONFIRMED',
        vars: {
          amount: formatAmount(centsToDecimal(attempt.amount), await this.settings.currency()),
          account: smsAccount(attempt.creditAccount),
          loanNumber: loan.loanNumber,
        },
        entity: 'Loan',
        entityId: loan.id,
      });
    }
    return 'UNCONFIRMED';
  }

  /**
   * E-mails the staff who resolve disbursements that this payout waits for
   * them. Sent in the background: never delays or fails the payout itself.
   */
  private async alertStaff(
    template: 'PAYOUT_UNCONFIRMED' | 'PAYOUT_UNKNOWN',
    attempt: DisbursementAttemptRecord,
    loanId: string,
    said: string,
  ): Promise<void> {
    try {
      const subject = await this.directory.loan(loanId);
      if (!subject) return;
      void this.staffAlerts.send({
        template,
        vars: {
          loanNumber: subject.loanNumber,
          amount: formatAmount(centsToDecimal(attempt.amount), await this.settings.currency()),
          account: attempt.creditAccount,
          borrower: subject.borrowerName || subject.borrowerPhone,
          bankSaid: said,
        },
        about: { entity: 'Loan', entityId: loanId, providerId: subject.providerId, borrowerId: subject.borrowerId },
        link: consolePages.disbursements(template === 'PAYOUT_UNCONFIRMED' ? 'UNCONFIRMED' : 'UNKNOWN'),
      });
    } catch (error) {
      this.logger.error({ err: error, loanId }, 'Staff could not be e-mailed about a payout');
    }
  }

  async processQueue(limit = 50): Promise<QueueRunResult> {
    const before = new Date(Date.now() - STALE_SENT_MS);
    let markedUnknown = 0;
    let bookedUnconfirmed = 0;
    if (await this.settings.bookUnconfirmedPayouts()) {
      // Interrupted mid-call: the request may have reached the bank and paid.
      for (const attempt of await this.attempts.staleSent(before, limit)) {
        const loan = await this.loans.find(attempt.loanId);
        if (!loan || loan.status !== 'PENDING_DISBURSEMENT') continue;
        const status = await this.bookUnconfirmed(attempt, loan, { errorMessage: INTERRUPTED }, SYSTEM_ACTOR);
        if (status === 'UNCONFIRMED') bookedUnconfirmed += 1;
        else markedUnknown += 1;
      }
    } else {
      markedUnknown = await this.attempts.staleSentToUnknown(before, INTERRUPTED);
    }
    if (!(await this.settings.disbursementsEnabled())) {
      return { markedUnknown, bookedUnconfirmed, attempted: 0, results: {}, paused: true };
    }
    const queued = await this.attempts.queuedLoanIds(limit);
    const results: Record<string, number> = {};
    for (const loanId of queued) {
      const status = await this.execute(loanId);
      results[status] = (results[status] ?? 0) + 1;
    }
    return { markedUnknown, bookedUnconfirmed, attempted: queued.length, results, paused: false };
  }

  /** Platform staff run the queue by hand (audited). */
  async runQueueAs(principal: Principal): Promise<QueueRunResult> {
    if (isConfined(principal)) throw new ApiError(403, 'Only platform staff can run the disbursement queue.');
    const result = await this.processQueue();
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'DISBURSEMENT_QUEUE_RUN',
      details: result,
    });
    return result;
  }

  async list(principal: Principal, status: string | undefined, page: number, pageSize: number) {
    return this.attempts.page({ ...(await this.access.scopeOf(principal)), status }, page, pageSize);
  }

  /**
   * An attempt whose outcome is in doubt, for a resolution request: one core
   * banking never answered (the loan waits unbooked), or one it did not
   * confirm while the loan was booked anyway (to reconcile).
   */
  async unresolved(principal: Principal, attemptId: string) {
    const attempt = await this.attempts.find(attemptId);
    const loan = attempt ? await this.loans.find(attempt.loanId) : null;
    if (!attempt || !loan) throw new ApiError(404, 'Disbursement not found.');
    await this.access.assertRecord(principal, loan, 'Disbursement');
    if (!['UNKNOWN', 'SENT', 'UNCONFIRMED'].includes(attempt.status)) {
      throw new ApiError(409, 'Only a disbursement with an unknown or unconfirmed outcome needs resolving.');
    }
    return { attempt, loan };
  }

  /** Why "the money did not arrive" would be refused now for a booked payout, or null. */
  async notReceivedProblem(attemptId: string): Promise<string | null> {
    const attempt = await this.attempts.find(attemptId);
    const loan = attempt ? await this.loans.find(attempt.loanId) : null;
    if (!attempt || !loan || attempt.status !== 'UNCONFIRMED') return null;
    return this.origination.unconfirmedPayoutProblem(loan);
  }

  /**
   * An operator's decision on a disbursement left in doubt, taken after
   * checking the transfer in core banking (maker–checker). For a payout the
   * loan was booked on (UNCONFIRMED): it arrived, and the loan carries on; or
   * it did not, and the loan is reversed. For one never answered (UNKNOWN):
   * the loan is booked from today, or cancelled.
   */
  async resolve(
    attemptId: string,
    resolution: 'CONFIRM' | 'FAIL',
    input: { reference?: string | null; note: string },
    actor: LendingActor,
  ) {
    const attempt = await this.attempts.find(attemptId);
    if (!attempt) throw new ApiError(404, 'Disbursement attempt not found.');
    if (attempt.status === 'UNCONFIRMED') return this.reconcile(attempt, resolution, input, actor);
    if (!['UNKNOWN', 'SENT'].includes(attempt.status)) {
      throw new ApiError(409, `Only an attempt with an unknown outcome can be resolved (this one is ${attempt.status}).`);
    }
    const outcome = { reference: input.reference ?? attempt.cbsReference, note: input.note };
    return resolution === 'CONFIRM'
      ? this.origination.confirm(attemptId, outcome, actor)
      : this.origination.fail(attemptId, { ...outcome, errorMessage: `Resolved as failed: ${input.note}` }, actor);
  }

  /** Reconciling a payout the loan was booked on; the borrower is told the outcome. */
  private async reconcile(
    attempt: DisbursementAttemptRecord,
    resolution: 'CONFIRM' | 'FAIL',
    input: { reference?: string | null; note: string },
    actor: LendingActor,
  ) {
    const phone = (await this.directory.loan(attempt.loanId))?.borrowerPhone;
    if (resolution === 'CONFIRM') {
      const reference = input.reference ?? attempt.cbsReference;
      if (!reference) throw new ApiError(400, 'Enter the core banking reference that proves the transfer.', 'reference');
      const { loan } = await this.origination.confirmBookedPayout(attempt.id, { reference, note: input.note }, actor);
      if (phone) {
        const booked = await this.loans.find(loan.id);
        const firstDue = [...(booked?.installments ?? [])].sort((a, b) => a.number - b.number)[0];
        void this.notifier.notify({
          phone,
          template: 'LOAN_DISBURSED',
          vars: {
            amount: formatAmount(centsToDecimal(attempt.amount), await this.settings.currency()),
            account: smsAccount(attempt.creditAccount),
            loanNumber: loan.loanNumber,
            dueDate: firstDue ? formatDay(firstDue.dueDay) : '',
          },
          varsAm: { dueDate: firstDue ? formatDayEthiopic(firstDue.dueDay) : '' },
          entity: 'Loan',
          entityId: loan.id,
        });
      }
      return loan;
    }
    const { loan } = await this.origination.reverseUnconfirmedPayout(attempt.id, { note: input.note }, actor);
    if (phone) {
      // It did not arrive, and nothing is owed.
      void this.notifier.notify({
        phone,
        template: 'DISBURSEMENT_FAILED',
        vars: { loanNumber: loan.loanNumber, account: smsAccount(attempt.creditAccount) },
        entity: 'Loan',
        entityId: loan.id,
      });
    }
    return loan;
  }

  find(attemptId: string) {
    return this.attempts.find(attemptId);
  }

  // ── A payout the bank returned ────────────────────────────────────────────

  /** A loan whose confirmed payout may be reversed, for a request; with the attempt that paid it. */
  async reversible(principal: Principal, loanId: string) {
    const loan = await this.loans.find(loanId);
    if (!loan) throw new ApiError(404, 'Loan not found.');
    await this.access.assertRecord(principal, loan, 'Loan');
    const problem = await this.origination.payoutReversalProblem(loan);
    if (problem) throw new ApiError(409, problem);
    return { loan, attempt: await this.attempts.confirmed(loanId) };
  }

  confirmedPayout(loanId: string) {
    return this.attempts.confirmed(loanId);
  }

  async reversePayout(
    loanId: string,
    input: { reference: string; reason: string },
    actor: LendingActor,
  ): Promise<string | null> {
    const { loan, journalNo } = await this.origination.reversePayout(loanId, input, actor);
    const phone = (await this.directory.loan(loanId))?.borrowerPhone;
    if (phone) {
      // The same words as a payout the bank refused: it did not arrive, and nothing is owed.
      void this.notifier.notify({
        phone,
        template: 'DISBURSEMENT_FAILED',
        vars: { loanNumber: loan.loanNumber, account: smsAccount(loan.disbursementAccount) },
        entity: 'Loan',
        entityId: loanId,
      });
    }
    return journalNo;
  }
}
