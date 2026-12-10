import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { businessHour, dayToIso, today } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { DAILY_CLAIMS, type DailyClaims } from '#modules/lending/kernel/application/ports/daily-claims.port.js';
import { isConfined } from '#modules/lending/kernel/application/staff-scope.js';
import { SmsCampaignSender, type SenderOutcome } from '#modules/lending/campaigns/application/sms-campaign-sender.service.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { BorrowerDocuments } from '#modules/lending/borrowers/application/borrower-documents.service.js';
import { Disbursements, type QueueRunResult } from '#modules/lending/origination/application/disbursements.service.js';
import { WaitingApplications } from '#modules/lending/origination/application/waiting-applications.service.js';
import { LoanBook, type AccrualBatchResult } from '#modules/lending/servicing/application/loan-book.service.js';
import { RepaymentEvidence } from '#modules/lending/servicing/application/repayment-evidence.service.js';
import { ServicingUseCases } from '#modules/lending/servicing/application/servicing.use-cases.js';
import { WalletPayments } from '#modules/lending/servicing/application/wallet-payments.service.js';

export interface MaintenanceSummary {
  businessDate: string;
  expiredPayments: number;
  disbursements: QueueRunResult | null;
  /** Applications that waited for documents: moved on now they are approved, or lapsed. */
  waitingApplications: { movedOn: number; lapsed: number } | null;
  accrual: { processed: number; posted: number; failed: number; nplFlagged: number } | null;
  reminders: number | null;
  /** Borrowers told an installment that fell due yesterday is overdue. */
  overdueNotices: number | null;
  documentReminders: number | null;
  /** Receipts removed because the request they belonged to was never approved. */
  receiptsRemoved: number | null;
  /** Borrowers core banking was asked the branch of. */
  branchesAsked: number | null;
  /** Campaign messages of this pass; null when there was nothing to send. */
  campaigns: SenderOutcome | null;
  skipped?: string;
}

/** Borrowers whose branch core banking is asked for in a day. */
const BRANCHES_PER_DAY = 500;

/**
 * One maintenance pass. Every step is idempotent, so a missed run is caught
 * up by the next one and two drivers running at once do no harm:
 *
 *  - wallet payments nobody confirmed are marked expired;
 *  - applications waiting for documents move on once those are approved, or lapse;
 *  - queued disbursements are sent, and interrupted ones flagged for review;
 *  - every active loan is accrued to today (a no-op after the first run of the day);
 *  - due-date and document-expiry reminders, and overdue notices the day after an
 *    installment falls due unpaid, go out once per business day, from the configured hour;
 *  - receipts of repayment requests that were never approved are removed, once per business day;
 *  - branches core banking wrote its own way get the code of the bank's list;
 *  - core banking is asked for the branch of borrowers who have none, once per business day;
 *  - approved SMS campaigns go on sending, within their daily limit and hours.
 *
 * Driven by AppCore's job scheduler (LENDING_MAINTENANCE_JOB), the cron
 * endpoint, or the `lending:worker` CLI command.
 */
@Injectable()
export class LendingMaintenance {
  private readonly logger = new Logger('LendingMaintenance');
  private running = false;

  constructor(
    @Inject(DAILY_CLAIMS) private readonly claims: DailyClaims,
    private readonly payments: WalletPayments,
    private readonly disbursements: Disbursements,
    private readonly book: LoanBook,
    private readonly servicing: ServicingUseCases,
    private readonly documents: BorrowerDocuments,
    private readonly evidence: RepaymentEvidence,
    private readonly campaigns: SmsCampaignSender,
    private readonly banking: BorrowerBanking,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    private readonly waiting: WaitingApplications,
  ) {}

  async run(): Promise<MaintenanceSummary> {
    const day = today();
    const summary: MaintenanceSummary = {
      businessDate: dayToIso(day),
      expiredPayments: 0,
      disbursements: null,
      waitingApplications: null,
      accrual: null,
      reminders: null,
      overdueNotices: null,
      documentReminders: null,
      receiptsRemoved: null,
      branchesAsked: null,
      campaigns: null,
    };
    if (this.running) return { ...summary, skipped: 'A maintenance pass is already running in this process.' };
    this.running = true;

    try {
      summary.expiredPayments = await this.payments.expireStale();
      // Before the queue: a waiting application that becomes a loan is paid out in the same pass.
      summary.waitingApplications = await this.waiting.sweep();
      summary.disbursements = await this.disbursements.processQueue();

      const accrual = await this.book.accrueAll({ toDay: day });
      summary.accrual = {
        processed: accrual.processed,
        posted: accrual.posted,
        failed: accrual.failed,
        nplFlagged: accrual.nplFlagged,
      };
      if (accrual.failed > 0) {
        this.logger.error({ errors: accrual.errors.slice(0, 20) }, 'Accrual failures');
      }

      // The day's claim is taken only once the send hour has come, so a pass just
      // after midnight cannot spend it and text borrowers in the night.
      const reminderHour = (await this.settings.reminderHour()) || 0;
      if (businessHour() >= reminderHour && (await this.claims.claim('reminders', day))) {
        summary.reminders = await this.servicing.sendDueReminders(day);
      }
      // After the accrual above, so the amount includes the first day's penalty.
      if (businessHour() >= reminderHour && (await this.claims.claim('overdueNotices', day))) {
        summary.overdueNotices = await this.servicing.sendOverdueNotices(day);
      }
      if (businessHour() >= reminderHour && (await this.claims.claim('documentReminders', day))) {
        summary.documentReminders = await this.documents.sendExpiryReminders(day);
      }
      if (await this.claims.claim('receiptCleanup', day)) {
        summary.receiptsRemoved = await this.evidence.purgeUnlinked();
      }
      await this.banking.matchBranchesToList();
      if (await this.claims.claim('borrowerBranches', day)) {
        summary.branchesAsked = await this.banking.learnMissingBranches(BRANCHES_PER_DAY);
      }
      const sent = await this.campaigns.run();
      if (sent.sent + sent.failed + sent.skipped > 0) summary.campaigns = sent;

      const changed =
        summary.expiredPayments > 0 ||
        (summary.waitingApplications?.movedOn ?? 0) > 0 ||
        (summary.waitingApplications?.lapsed ?? 0) > 0 ||
        (summary.disbursements?.attempted ?? 0) > 0 ||
        (summary.disbursements?.markedUnknown ?? 0) > 0 ||
        (summary.disbursements?.bookedUnconfirmed ?? 0) > 0 ||
        (summary.accrual?.processed ?? 0) > 0 ||
        (summary.reminders ?? 0) > 0 ||
        (summary.overdueNotices ?? 0) > 0 ||
        (summary.documentReminders ?? 0) > 0 ||
        (summary.receiptsRemoved ?? 0) > 0 ||
        (summary.branchesAsked ?? 0) > 0 ||
        summary.campaigns !== null;
      if (changed) {
        await this.audit.record({
          actorId: 'SYSTEM',
          actorType: 'SYSTEM',
          action: 'MAINTENANCE_RUN',
          details: { ...summary, accrualErrors: accrual.errors.slice(0, 20) },
        });
      }
      return summary;
    } finally {
      this.running = false;
    }
  }

  /** Platform finance staff accrue the whole book by hand (audited). */
  async accrueAs(principal: Principal): Promise<AccrualBatchResult> {
    if (isConfined(principal)) {
      throw new ApiError(403, 'Only platform finance staff can run the accrual batch.');
    }
    const result = await this.book.accrueAll();
    const trimmed = { ...result, errors: result.errors.slice(0, 20) };
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'ACCRUAL_BATCH_RUN',
      details: trimmed,
    });
    return trimmed;
  }
}
