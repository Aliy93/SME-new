import { renderTemplate, smsParts } from '#modules/lending/domain/notification-templates.js';

export const CAMPAIGN_PURPOSES = ['NOTICE', 'OFFER'] as const;
export type CampaignPurpose = (typeof CAMPAIGN_PURPOSES)[number];

export const CAMPAIGN_STATUSES = ['DRAFT', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const RECIPIENT_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'UNKNOWN'] as const;
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];

/** Groups of borrowers, by what they have with the lender (or with any, for the platform). */
export const AUDIENCE_GROUPS = ['ALL', 'NEVER_BORROWED', 'OPEN_LOAN', 'DUE_SOON', 'OVERDUE', 'PAID_OFF'] as const;
export type AudienceGroup = (typeof AUDIENCE_GROUPS)[number];

export interface Audience {
  group: AudienceGroup;
  /** Only this product's loans (or, for those without loans, nobody). */
  productId: string | null;
  /** DUE_SOON: an installment falls due within so many days. OVERDUE: at least so many days late. */
  days: number | null;
}

export const AUDIENCE_LABELS: Readonly<Record<AudienceGroup, string>> = {
  ALL: 'Every borrower',
  NEVER_BORROWED: 'Borrowers who have not taken a loan yet',
  OPEN_LOAN: 'Borrowers with an open loan',
  DUE_SOON: 'Borrowers with an installment due soon',
  OVERDUE: 'Borrowers who are late',
  PAID_OFF: 'Borrowers who repaid and have no open loan',
};

export function describeAudience(audience: Audience): string {
  const label = AUDIENCE_LABELS[audience.group];
  if (audience.group === 'DUE_SOON') return `${label} (within ${audience.days ?? 7} days)`;
  if (audience.group === 'OVERDUE') return `${label} (at least ${audience.days ?? 1} days)`;
  return label;
}

export function parseAudience(json: string): Audience {
  const value = JSON.parse(json) as Partial<Audience>;
  if (!value.group || !AUDIENCE_GROUPS.includes(value.group)) throw new Error('Unreadable audience');
  return { group: value.group, productId: value.productId ?? null, days: value.days ?? null };
}

export const MAX_CAMPAIGN_LENGTH = 480;
const PLACEHOLDER = /\{(\w+)\}/g;
export const CAMPAIGN_PLACEHOLDERS = ['name', 'lender', 'platform'] as const;

/** What is wrong with a campaign text, or null when it can be used. */
export function campaignTextProblem(body: string, label: string): string | null {
  const text = body.trim();
  if (!text) return `${label} cannot be empty.`;
  if (text.length > MAX_CAMPAIGN_LENGTH) return `${label} is longer than ${MAX_CAMPAIGN_LENGTH} characters.`;
  const unknown = [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]!))].filter(
    (name) => !(CAMPAIGN_PLACEHOLDERS as readonly string[]).includes(name),
  );
  if (unknown.length) {
    return `${label} uses ${unknown.map((n) => `{${n}}`).join(', ')}. Available: ${CAMPAIGN_PLACEHOLDERS.map((n) => `{${n}}`).join(', ')}.`;
  }
  return null;
}

/** A borrower's message: by first name when the bank gave one. */
export function campaignMessage(
  body: string,
  values: { fullName: string | null; lender: string; platform: string; fallbackName: string },
): string {
  const name = values.fullName?.trim().split(/\s+/)[0] || values.fallbackName;
  return renderTemplate(body, { name, lender: values.lender, platform: values.platform });
}

/** Whether campaigns may send at this hour. */
export const withinHours = (hour: number, from: number, to: number): boolean => hour >= from && hour < to;

/** Days a group takes at the daily limit, today included. */
export const daysToSend = (recipients: number, dailyLimit: number): number =>
  Math.max(1, Math.ceil(recipients / Math.max(1, dailyLimit)));

export { smsParts };
