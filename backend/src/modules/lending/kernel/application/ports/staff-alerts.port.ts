import type { StaffEmailName } from '#modules/lending/domain/staff-email-templates.js';

export interface StaffAlert {
  template: StaffEmailName;
  /**
   * Placeholder values. `borrower` and `provider` are filled in from the
   * record when not given.
   */
  vars: Record<string, string>;
  /** The record it is about: decides who is told (its provider, its borrower's branch) and is logged. */
  about: {
    entity: 'Loan' | 'LoanApplication';
    entityId: string;
    providerId: string | null;
    borrowerId: string | null;
  };
  /** The console page the e-mail links to. */
  link: string;
}

/**
 * E-mails to lending staff about work waiting for them, from the editable
 * templates, every one logged. Never interrupts the operation that triggered
 * it: a booked loan stays booked whether or not the e-mail goes out.
 */
export interface StaffAlerts {
  /** Never throws; resolves once every recipient was tried (how many it reached, or null if the attempt broke). */
  send(alert: StaffAlert): Promise<number | null>;
}

export const STAFF_ALERTS = Symbol('StaffAlerts');
