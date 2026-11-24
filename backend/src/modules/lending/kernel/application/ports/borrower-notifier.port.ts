import type { TemplateName } from '#modules/lending/domain/notification-templates.js';

export type NotifyOutcome = 'SENT' | 'FAILED' | 'SKIPPED';

export interface BorrowerMessage {
  /** Recipient in the stored 251XXXXXXXXX form. */
  phone: string;
  template: TemplateName;
  vars: Record<string, string>;
  /** Values that read differently in the Amharic message, such as dates in the Ethiopian calendar. */
  varsAm?: Record<string, string>;
  /** The record the message is about (for the delivery log). */
  entity?: string;
  entityId?: string;
  /** The provider whose book it belongs to; found from the record when omitted. */
  providerId?: string;
}

/**
 * Borrower SMS from the editable templates, every message logged as sent. A
 * failure never interrupts the operation that triggered it: a disbursed loan
 * stays disbursed whether or not the confirmation arrives.
 */
export interface BorrowerNotifier {
  /** Never throws; null means the attempt itself broke. */
  notify(message: BorrowerMessage): Promise<NotifyOutcome | null>;
  /** False only when an operator has switched the message off. */
  isTemplateActive(code: TemplateName): Promise<boolean>;
}

export const BORROWER_NOTIFIER = Symbol('BorrowerNotifier');
