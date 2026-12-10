import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  SETTINGS,
  type SettingDefinition,
  type Settings,
} from '#core/application/ports/settings.port.js';
import { websiteAddress } from '#core/application/website-address.js';
import { PAYMENT_WINDOW_MINUTES } from '#modules/lending/domain/payment-window.js';
import {
  MAX_PLATFORM_LOGO_URI_LENGTH,
  platformLogoIssue,
} from '#modules/lending/domain/platform-logo.js';

/**
 * The lending module's runtime settings, in AppCore's settings service (same
 * screen, same audit trail, same maker–checker for sensitive values). Keys are
 * the ones SME used, so values carried over from the SME database apply as
 * they were. The currency is AppCore's `format.currencyCode`; staff lockout is
 * AppCore's sign-in policy.
 */
export const LENDING_SETTINGS: readonly SettingDefinition[] = [
  {
    key: 'platform.name',
    group: 'platform',
    type: 'string',
    label: 'Platform name',
    description: 'Shown in the borrower app, the console and SMS messages.',
    default: 'SME Lending',
    required: true,
    max: 80,
    public: true,
  },
  {
    key: 'platform.logo',
    group: 'platform',
    type: 'image',
    label: 'Brand logo',
    description:
      'Shown in the console sidebar, the borrower app header and the sign-in screens. Leave it empty to use the built-in mark. A square image reads best.',
    default: null,
    max: MAX_PLATFORM_LOGO_URI_LENGTH,
    // PNG, JPEG, WEBP or SVG (base64), as SME accepted.
    validate: platformLogoIssue,
    public: true,
  },
  {
    key: 'platform.supportPhone',
    group: 'platform',
    type: 'string',
    label: 'Support phone',
    description: 'Contact number shown to borrowers.',
    default: '',
    max: 40,
    public: true,
  },
  {
    key: 'lending.applicationsEnabled',
    group: 'lending',
    type: 'boolean',
    label: 'Accept new applications',
    description: 'When off, borrowers can still view and repay loans but cannot apply for new ones.',
    default: true,
    sensitive: true,
  },
  {
    key: 'lending.linkPhoneByVerifiedAccount',
    group: 'lending',
    type: 'boolean',
    label: 'Recognise a borrower who changed phone number',
    description:
      'When a number we do not know signs in, ask core banking which accounts it holds and match it to the borrower who already holds one of them, so their existing loan stays visible and payable. Only ever matches a single borrower on a bank-confirmed account, and writes every link to the audit log. Turn off to link phone numbers only through an approved phone change.',
    default: true,
    sensitive: true,
  },
  {
    key: 'lending.refuseAfterWriteOff',
    group: 'lending',
    type: 'boolean',
    label: 'Refuse borrowers with a written-off loan',
    description:
      'A write-off is a default. When on, a borrower with any written-off loan cannot borrow again from any provider. The overdue (NPL) flag alone clears once the loan leaves the active book, so this is what keeps a defaulter out.',
    default: true,
    sensitive: true,
  },
  {
    key: 'lending.disbursementsEnabled',
    group: 'lending',
    type: 'boolean',
    label: 'Send disbursements to core banking',
    description:
      'The kill switch. When off, nothing is sent to core banking: borrowers cannot apply for any loan, no application can be approved, and loans already approved wait in the queue until it is switched back on.',
    default: true,
    sensitive: true,
  },
  {
    key: 'lending.bookUnconfirmedPayouts',
    group: 'lending',
    type: 'boolean',
    label: 'Keep the loan when core banking does not confirm the payout',
    description:
      'When core banking refuses a payout or gives no clear answer, the money may still have reached the borrower: the loan is booked as paid out and waits on the Disbursements page until reconciliation shows whether it arrived. If it did not, the loan is reversed and nothing is owed. When off, a refused payout cancels the loan at once and an unanswered one waits for an operator. A payout that never left the platform always cancels the loan.',
    default: true,
    sensitive: true,
  },
  {
    key: 'lending.maxOpenLoansPerBorrower',
    group: 'lending',
    type: 'number',
    label: 'Maximum open loans per borrower',
    description: 'Across all providers and products, including loans awaiting disbursement.',
    default: 3,
    min: 1,
    max: 20,
    unit: 'loans',
    sensitive: true,
  },
  {
    key: 'lending.bankDataRefreshHours',
    group: 'lending',
    type: 'number',
    label: 'Read a borrower’s bank records again after',
    description:
      'Income, balances and six months of statements, for lenders whose scoring uses them. Read in the background when the borrower signs in or looks at an offer and the figures are older than this.',
    default: 24,
    min: 1,
    max: 720,
    unit: 'hours',
    sensitive: true,
  },
  {
    key: 'lending.bankDataMaxAgeDays',
    group: 'lending',
    type: 'number',
    label: 'Never decide on bank records older than',
    description:
      'When core banking cannot be reached, the last figures it gave still count until they are this old. After that the borrower waits until the bank answers.',
    default: 31,
    min: 1,
    max: 365,
    unit: 'days',
    sensitive: true,
  },
  {
    key: 'lending.documentReviewHours',
    group: 'lending',
    type: 'number',
    label: 'Target time to review a borrower document',
    description:
      'Documents waiting longer than this are flagged in the review queue and on the dashboard, and borrowers are told to expect an answer within it. 0: no target.',
    default: 4,
    min: 0,
    max: 168,
    unit: 'hours',
  },
  {
    key: 'lending.applicationWaitDays',
    group: 'lending',
    type: 'number',
    label: 'How long an application waits for its documents',
    description:
      'A borrower may apply while their documents are still being checked: the application moves on by itself once they are approved. If they are not approved within this many days, it lapses and the borrower is told by SMS that they can apply again.',
    default: 7,
    min: 1,
    max: 60,
    unit: 'days',
    sensitive: true,
  },
  {
    key: 'payments.pendingTimeoutMinutes',
    group: 'payments',
    type: 'number',
    label: 'Wait for a wallet payment',
    description:
      'How long a started wallet payment blocks a second one on the same loan, and how long the borrower’s screen waits. The gateway confirms within two minutes, and a cancelled PIN sends nothing. A confirmation that arrives later is still applied.',
    default: PAYMENT_WINDOW_MINUTES,
    min: 1,
    max: 1440,
    unit: 'minutes',
  },
  {
    key: 'payments.maxBackdateDays',
    group: 'payments',
    type: 'number',
    label: 'How far back a payment may be dated',
    description:
      'A payment made at a branch, or one the gateway never confirmed, is recorded on the day it was paid, so the borrower is not charged for the days until it was approved. 0: always the day of approval.',
    default: 7,
    min: 0,
    max: 90,
    unit: 'days',
    sensitive: true,
  },
  {
    key: 'payments.manualLimit',
    group: 'payments',
    type: 'number',
    label: 'Largest manual repayment',
    description: 'The most one request may record, in the currency of the loans. 0: no limit.',
    default: 0,
    min: 0,
    max: 1_000_000_000,
    sensitive: true,
  },
  {
    key: 'payments.receiptRequired',
    group: 'payments',
    type: 'boolean',
    label: 'A manual repayment needs a receipt',
    description: 'When on, the receipt or bank slip must be attached before the request is sent.',
    default: false,
    sensitive: true,
  },
  {
    key: 'notifications.enabled',
    group: 'notifications',
    type: 'boolean',
    label: 'Borrower SMS',
    description:
      'Master switch for every borrower message: application updates, disbursement confirmations, repayment receipts and due-date reminders. While off, messages are logged as skipped. Wording and per-message switches are under SMS & email.',
    default: true,
  },
  {
    key: 'notifications.language',
    group: 'notifications',
    type: 'select',
    label: 'SMS language',
    description:
      'Messages with Amharic text go out in Amharic; any message without it is sent in English.',
    default: 'en',
    options: ['en', 'am'],
  },
  {
    key: 'notifications.reminderDaysBefore',
    group: 'notifications',
    type: 'number',
    label: 'Reminder before due date',
    description:
      'Borrowers are reminded this many days before an installment falls due. 0 turns reminders off.',
    default: 2,
    min: 0,
    max: 30,
    unit: 'days',
  },
  {
    key: 'notifications.reminderHour',
    group: 'notifications',
    type: 'number',
    label: 'Earliest reminder hour',
    description:
      'Reminders go out on the first maintenance run after this hour, in business time, so they never arrive overnight. 9 means from 09:00.',
    default: 9,
    min: 0,
    max: 23,
    unit: '24-hour clock',
  },
  {
    key: 'notifications.campaignDailyLimit',
    group: 'notifications',
    type: 'number',
    label: 'Campaign messages per day',
    description: 'The most SMS all campaigns together send in one day. The rest go out on the following days.',
    default: 1000,
    min: 1,
    max: 100_000,
    unit: 'SMS',
    sensitive: true,
  },
  {
    key: 'notifications.campaignFromHour',
    group: 'notifications',
    type: 'number',
    label: 'Campaigns send from',
    description: 'No campaign message is sent before this hour.',
    default: 8,
    min: 6,
    max: 20,
    unit: 'o’clock',
    sensitive: true,
  },
  {
    key: 'notifications.campaignToHour',
    group: 'notifications',
    type: 'number',
    label: 'Campaigns send until',
    description: 'No campaign message is sent from this hour on.',
    default: 19,
    min: 7,
    max: 22,
    unit: 'o’clock',
    sensitive: true,
  },
  {
    key: 'notifications.documentExpiryDays',
    group: 'notifications',
    type: 'number',
    label: 'Reminder before a document expires',
    description:
      'Borrowers are reminded this many days before an approved document expires, so they can upload the renewed one before it stops counting. Sent from the earliest reminder hour. 0 turns these reminders off.',
    default: 14,
    min: 0,
    max: 90,
    unit: 'days',
  },
];

/** Typed reads of the lending settings (cached by the settings service). */
@Injectable()
export class LendingSettings implements OnModuleInit {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  onModuleInit(): void {
    this.settings.define(LENDING_SETTINGS);
  }

  platformName = () => this.settings.string('platform.name');
  /** What e-mail links begin with: the website address set under E-mail, else the server's own. */
  websiteAddress = (serverAddress: string) => websiteAddress(this.settings, serverAddress);
  async platformLogo(): Promise<string | null> {
    const value = await this.settings.get('platform.logo');
    return typeof value === 'string' && value ? value : null;
  }
  supportPhone = () => this.settings.string('platform.supportPhone');
  currency = () => this.settings.string('format.currencyCode');
  /**
   * The money format ("format.*" settings, keyed as stored) for the borrower
   * app, which has no staff session to read the public settings with.
   */
  async moneyFormat(): Promise<Record<string, string | number>> {
    const keys = ['format.currencyCode', 'format.currencyPosition', 'format.decimalSeparator', 'format.thousandSeparator'];
    const [texts, decimals] = await Promise.all([
      Promise.all(keys.map((key) => this.settings.string(key))),
      this.settings.number('format.decimals'),
    ]);
    return { ...Object.fromEntries(keys.map((key, i) => [key, texts[i] ?? ''])), 'format.decimals': decimals };
  }
  applicationsEnabled = () => this.settings.boolean('lending.applicationsEnabled');
  linkPhoneByVerifiedAccount = () => this.settings.boolean('lending.linkPhoneByVerifiedAccount');
  refuseAfterWriteOff = () => this.settings.boolean('lending.refuseAfterWriteOff');
  disbursementsEnabled = () => this.settings.boolean('lending.disbursementsEnabled');
  /** Book a loan whose payout core banking refused or did not answer, until reconciliation. */
  bookUnconfirmedPayouts = () => this.settings.boolean('lending.bookUnconfirmedPayouts');
  maxOpenLoansPerBorrower = () => this.settings.number('lending.maxOpenLoansPerBorrower');
  bankDataRefreshHours = () => this.settings.number('lending.bankDataRefreshHours');
  bankDataMaxAgeDays = () => this.settings.number('lending.bankDataMaxAgeDays');
  /** 0: no review-time target. */
  documentReviewHours = () => this.settings.number('lending.documentReviewHours');
  applicationWaitDays = () => this.settings.number('lending.applicationWaitDays');
  pendingPaymentTimeoutMinutes = () => this.settings.number('payments.pendingTimeoutMinutes');
  maxBackdateDays = () => this.settings.number('payments.maxBackdateDays');
  /** In whole currency units; 0 is no limit. */
  manualRepaymentLimit = () => this.settings.number('payments.manualLimit');
  receiptRequired = () => this.settings.boolean('payments.receiptRequired');
  notificationsEnabled = () => this.settings.boolean('notifications.enabled');
  async smsLanguage(): Promise<'en' | 'am'> {
    return (await this.settings.string('notifications.language')) === 'am' ? 'am' : 'en';
  }
  reminderDaysBefore = () => this.settings.number('notifications.reminderDaysBefore');
  reminderHour = () => this.settings.number('notifications.reminderHour');
  campaignDailyLimit = () => this.settings.number('notifications.campaignDailyLimit');
  campaignFromHour = () => this.settings.number('notifications.campaignFromHour');
  campaignToHour = () => this.settings.number('notifications.campaignToHour');
  documentExpiryDays = () => this.settings.number('notifications.documentExpiryDays');
}
