import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  SETTINGS,
  type SettingDefinition,
  type Settings,
} from '#core/application/ports/settings.port.js';
import {
  isValidPlatformLogo,
  MAX_PLATFORM_LOGO_URI_LENGTH,
  PLATFORM_LOGO_ERROR,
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
    validate: (value) => (isValidPlatformLogo(value) ? null : PLATFORM_LOGO_ERROR),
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
      'The kill switch. When off, approved loans wait in the queue and nothing is sent to core banking until it is switched back on.',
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
    key: 'payments.pendingTimeoutMinutes',
    group: 'payments',
    type: 'number',
    label: 'Unconfirmed payment timeout',
    description: 'A wallet payment not confirmed by the gateway within this time is marked expired.',
    default: 30,
    min: 1,
    max: 1440,
    unit: 'minutes',
  },
  {
    key: 'notifications.enabled',
    group: 'notifications',
    type: 'boolean',
    label: 'Borrower SMS',
    description:
      'Master switch for every borrower message: application updates, disbursement confirmations, repayment receipts and due-date reminders. While off, messages are logged as skipped. Wording and per-message switches are under Notifications.',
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
  async platformLogo(): Promise<string | null> {
    const value = await this.settings.get('platform.logo');
    return typeof value === 'string' && value ? value : null;
  }
  supportPhone = () => this.settings.string('platform.supportPhone');
  currency = () => this.settings.string('format.currencyCode');
  applicationsEnabled = () => this.settings.boolean('lending.applicationsEnabled');
  linkPhoneByVerifiedAccount = () => this.settings.boolean('lending.linkPhoneByVerifiedAccount');
  refuseAfterWriteOff = () => this.settings.boolean('lending.refuseAfterWriteOff');
  disbursementsEnabled = () => this.settings.boolean('lending.disbursementsEnabled');
  maxOpenLoansPerBorrower = () => this.settings.number('lending.maxOpenLoansPerBorrower');
  pendingPaymentTimeoutMinutes = () => this.settings.number('payments.pendingTimeoutMinutes');
  notificationsEnabled = () => this.settings.boolean('notifications.enabled');
  async smsLanguage(): Promise<'en' | 'am'> {
    return (await this.settings.string('notifications.language')) === 'am' ? 'am' : 'en';
  }
  reminderDaysBefore = () => this.settings.number('notifications.reminderDaysBefore');
  reminderHour = () => this.settings.number('notifications.reminderHour');
  documentExpiryDays = () => this.settings.number('notifications.documentExpiryDays');
}
