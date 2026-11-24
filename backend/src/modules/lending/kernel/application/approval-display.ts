import type {
  ApprovalDisplay,
  ApprovalPresentationRow,
} from '#core/application/ports/approval.port.js';
import { formatAmount } from '#modules/lending/domain/money.js';

/**
 * Building blocks for the review screen of a lending change: each kind of
 * request says what it is about, what approving it does, and which fields
 * change — labelled, formatted, and compared with the record as it is now.
 */

export type Values = Record<string, unknown>;

export interface DisplayContext {
  currency: string;
  money: (value: unknown) => string;
}

/** Text of a scalar value; objects and arrays as JSON. */
export function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString();
  }
  return '';
}

export function displayContext(currency: string): DisplayContext {
  return {
    currency,
    money: (value: unknown) => {
      try {
        return formatAmount(asText(value), currency);
      } catch {
        return asText(value) || '—';
      }
    },
  };
}

export const text = (
  value: unknown,
  options: { mono?: boolean; empty?: string } = {},
): ApprovalDisplay => {
  const s = asText(value).trim();
  return s
    ? { type: 'text', text: s, mono: options.mono }
    : { type: 'text', text: options.empty ?? '—', muted: true };
};

export const yesNo = (value: unknown, yes = 'Yes', no = 'No'): ApprovalDisplay =>
  text(value === true || value === 'true' ? yes : no);

export const long = (value: unknown, empty = '—'): ApprovalDisplay => ({
  type: 'long',
  text: (typeof value === 'string' ? value : '') || empty,
});

export const same = (a: ApprovalDisplay | null, b: ApprovalDisplay | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export interface FieldSpec {
  label: string;
  show: (record: Values, ctx: DisplayContext) => ApprovalDisplay;
}

/** One row per field: before (or nothing, for a creation) and after. */
export function compareRows(
  specs: readonly FieldSpec[],
  before: Values | null,
  after: Values,
  ctx: DisplayContext,
): ApprovalPresentationRow[] {
  return specs.map((spec) => {
    const b = before ? spec.show(before, ctx) : null;
    const a = spec.show(after, ctx);
    return { label: spec.label, before: b, after: a, changed: !before || !same(b, a) };
  });
}

/** A row for a one-off action (nothing to compare with). */
export const oneOff = (label: string, after: ApprovalDisplay): ApprovalPresentationRow => ({
  label,
  before: null,
  after,
  changed: true,
});

/** True when the record changed after the request was made (the maker saw other values). */
export function drifted(
  specs: readonly FieldSpec[],
  atRequest: Values | null,
  now: Values | null,
  ctx: DisplayContext,
): boolean {
  if (!atRequest || !now) return false;
  return specs.some((spec) => !same(spec.show(atRequest, ctx), spec.show(now, ctx)));
}

export function reasonOf(payload: Values, key = 'reason'): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
