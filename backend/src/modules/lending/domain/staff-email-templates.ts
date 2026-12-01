import { lp } from './access/lending-permissions.js';
import { COMMON_PLACEHOLDERS } from './notification-templates.js';

/**
 * The e-mails lending staff are sent about work waiting for them: payouts to
 * reconcile or resolve, applications to review. Each names when it goes out,
 * who receives it (active staff holding `permission` whose provider and branch
 * the record belongs to), the placeholders it may use and its default wording.
 * Approval requests are not here: AppCore already tells checkers about those.
 *
 * Free of database imports, like notification-templates.ts. Operator wording
 * lives in `StaffEmailTemplate`; an e-mail nobody has edited sends the default.
 */
export interface StaffEmailDefinition {
  code: string;
  name: string;
  /** When it is sent, for the operator deciding whether to switch it off. */
  trigger: string;
  /** Who receives it, in words. */
  recipients: string;
  /** The permission a recipient holds. */
  permission: string;
  /** Placeholders this e-mail is given, besides the ones every message has. */
  placeholders: readonly string[];
  subject: string;
  /** Paragraphs separated by a blank line. */
  body: string;
}

export const STAFF_EMAIL_DEFINITIONS = [
  {
    code: 'PAYOUT_UNCONFIRMED',
    name: 'Payout to reconcile',
    trigger:
      'Core banking refused a payout or gave no clear answer, and the loan was booked in case the money arrived.',
    recipients: 'Staff who resolve disbursements, for the loan’s provider and branch.',
    permission: lp('disbursements', 'update'),
    placeholders: ['loanNumber', 'amount', 'account', 'borrower', 'provider', 'bankSaid'],
    subject: 'Reconcile the payout of {loanNumber}',
    body:
      'Core banking did not confirm the payout of {amount} to account {account} for loan {loanNumber} ({borrower}, {provider}). It said: {bankSaid}\n\n' +
      'The loan is booked in case the money arrived, and the borrower cannot repay it until the payout is reconciled. Check the bank statement, then reconcile it on the Disbursements page: confirm it with the bank’s reference, or reverse the loan.',
  },
  {
    code: 'PAYOUT_UNKNOWN',
    name: 'Payout to resolve',
    trigger: 'A payout’s outcome is unknown and the loan could not be booked: it waits for an operator.',
    recipients: 'Staff who resolve disbursements, for the loan’s provider and branch.',
    permission: lp('disbursements', 'update'),
    placeholders: ['loanNumber', 'amount', 'account', 'borrower', 'provider', 'bankSaid'],
    subject: 'Resolve the payout of {loanNumber}',
    body:
      'The payout of {amount} to account {account} for loan {loanNumber} ({borrower}, {provider}) has an unknown outcome. {bankSaid}\n\n' +
      'Check the transfer in core banking, then resolve it on the Disbursements page.',
  },
  {
    code: 'APPLICATION_TO_REVIEW',
    name: 'Application to review',
    trigger:
      'An application waits for a loan officer (its product asks for a review): when the borrower applies, or once their documents are approved.',
    recipients: 'Staff who decide applications, for the provider and the borrower’s branch.',
    permission: lp('applications', 'approve'),
    placeholders: ['applicationNo', 'amount', 'borrower', 'product', 'provider'],
    subject: 'Application {applicationNo} is waiting for review',
    body: '{borrower} applied for {amount} of {product} ({provider}). Application {applicationNo} is waiting for a loan officer to approve or reject it.',
  },
] as const satisfies readonly StaffEmailDefinition[];

export type StaffEmailName = (typeof STAFF_EMAIL_DEFINITIONS)[number]['code'];

export const STAFF_EMAILS_BY_CODE = new Map<string, StaffEmailDefinition>(
  STAFF_EMAIL_DEFINITIONS.map((d) => [d.code, d]),
);

export const MAX_STAFF_EMAIL_SUBJECT = 200;
export const MAX_STAFF_EMAIL_BODY = 2000;

const PLACEHOLDER = /\{(\w+)\}/g;

export function staffEmailPlaceholders(definition: StaffEmailDefinition): string[] {
  return [...COMMON_PLACEHOLDERS, ...definition.placeholders];
}

/** What is wrong with a draft subject or body, or null when it can be saved. */
export function checkStaffEmailText(
  definition: StaffEmailDefinition,
  text: string,
  label: string,
  max: number,
): string | null {
  const value = text.trim();
  if (!value) return `${label} cannot be empty.`;
  if (value.length > max) return `${label} is longer than ${max} characters.`;
  const allowed = staffEmailPlaceholders(definition);
  const unknown = [...new Set([...value.matchAll(PLACEHOLDER)].map((m) => m[1]))].filter(
    (name) => !allowed.includes(name!),
  );
  if (unknown.length) {
    return `${label} uses ${unknown.map((n) => `{${n}}`).join(', ')}, which this e-mail does not have. Available: ${allowed
      .map((n) => `{${n}}`)
      .join(', ')}.`;
  }
  return null;
}

/** The body as paragraphs, placeholders filled; a blank line separates them. */
export function staffEmailParagraphs(body: string, vars: Record<string, string>): string[] {
  return body
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(PLACEHOLDER, (_, name: string) => vars[name] ?? '')
        .replace(/[ \t]{2,}/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}
