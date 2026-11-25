import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { formatDay, formatDayEthiopic } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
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
import { LOANS, type LoanRepository } from '#modules/lending/servicing/application/ports/loan.repository.js';
import {
  DISBURSEMENT_ATTEMPTS,
  type DisbursementAttemptRepository,
} from './ports/disbursement-attempt.repository.js';
import { LoanOrigination } from './loan-origination.service.js';

export type DisbursementRunStatus = 'QUEUED' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' | 'SKIPPED';

export interface QueueRunResult {
  markedUnknown: number;
  attempted: number;
  results: Record<string, number>;
  paused: boolean;
}

/** A request stuck in SENT this long was interrupted mid-call; its outcome is unknown. */
const STALE_SENT_MS = 10 * 60_000;

/**
 * Sending a loan's money through core banking and booking the result. Runs
 * on the server straight after the loan is created, and from the maintenance
 * pass for anything queued — never from the borrower's browser. The attempt is
 * claimed PENDING → SENT before the call, so two workers never send twice.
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
              account: attempt.creditAccount,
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
        await this.attempts.markUnknown(attempt.id, {
          ...outcome,
          errorMessage: `Core banking confirmed the transfer but it could not be booked: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        });
        return 'UNKNOWN';
      }
    }
    if (result.outcome === 'FAILED') {
      await this.origination.fail(attempt.id, outcome, actor);
      if (phone) {
        void this.notifier.notify({
          phone,
          template: 'DISBURSEMENT_FAILED',
          vars: { loanNumber: loan.loanNumber, account: attempt.creditAccount },
          entity: 'Loan',
          entityId: loanId,
        });
      }
      return 'FAILED';
    }
    await this.attempts.markUnknown(attempt.id, outcome);
    return 'UNKNOWN';
  }

  async processQueue(limit = 50): Promise<QueueRunResult> {
    const markedUnknown = await this.attempts.staleSentToUnknown(
      new Date(Date.now() - STALE_SENT_MS),
      'The request was interrupted before core banking answered. Check the transfer before resolving.',
    );
    if (!(await this.settings.disbursementsEnabled())) {
      return { markedUnknown, attempted: 0, results: {}, paused: true };
    }
    const queued = await this.attempts.queuedLoanIds(limit);
    const results: Record<string, number> = {};
    for (const loanId of queued) {
      const status = await this.execute(loanId);
      results[status] = (results[status] ?? 0) + 1;
    }
    return { markedUnknown, attempted: queued.length, results, paused: false };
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

  /** An attempt whose outcome core banking left in doubt, for a resolution request. */
  async unresolved(principal: Principal, attemptId: string) {
    const attempt = await this.attempts.find(attemptId);
    const loan = attempt ? await this.loans.find(attempt.loanId) : null;
    if (!attempt || !loan) throw new ApiError(404, 'Disbursement not found.');
    await this.access.assertRecord(principal, loan, 'Disbursement');
    if (!['UNKNOWN', 'SENT'].includes(attempt.status)) {
      throw new ApiError(409, 'Only a disbursement with an unknown outcome needs resolving.');
    }
    return { attempt, loan };
  }

  /**
   * An operator's decision on a disbursement left in doubt, taken after
   * checking the transfer in core banking (maker–checker).
   */
  async resolve(
    attemptId: string,
    resolution: 'CONFIRM' | 'FAIL',
    input: { reference?: string | null; note: string },
    actor: LendingActor,
  ) {
    const attempt = await this.attempts.find(attemptId);
    if (!attempt) throw new ApiError(404, 'Disbursement attempt not found.');
    if (!['UNKNOWN', 'SENT'].includes(attempt.status)) {
      throw new ApiError(409, `Only an attempt with an unknown outcome can be resolved (this one is ${attempt.status}).`);
    }
    const outcome = { reference: input.reference ?? attempt.cbsReference, note: input.note };
    return resolution === 'CONFIRM'
      ? this.origination.confirm(attemptId, outcome, actor)
      : this.origination.fail(attemptId, { ...outcome, errorMessage: `Resolved as failed: ${input.note}` }, actor);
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
        vars: { loanNumber: loan.loanNumber, account: loan.disbursementAccount },
        entity: 'Loan',
        entityId: loanId,
      });
    }
    return journalNo;
  }
}
