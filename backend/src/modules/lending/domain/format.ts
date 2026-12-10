import { textOf } from './validation.js';
import { isEthiopianMobile, normalizePhone } from '#core/domain/phone.js';
export { isEthiopianMobile, isValidEthiopianPhone, normalizePhone, toLocalPhone } from '#core/domain/phone.js';
/**
 * Display and identity formatting shared by server and client code.
 * Nothing here touches the database.
 */

export function maskPhone(phone: string | null | undefined) {
  if (!phone) return '—';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `${digits.slice(0, 4)}${'*'.repeat(Math.max(0, digits.length - 6))}${digits.slice(-2)}`;
}

export function maskAccount(account: string | null | undefined) {
  if (!account) return '—';
  const text = String(account);
  if (text.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, text.length - 4))}${text.slice(-4)}`;
}

/**
 * An account number as a text message carries it: the last four digits only
 * ("****7890"), as the app shows it. A message can be read over a shoulder,
 * forwarded or kept on a shared phone; the borrower knows their own account.
 */
export function smsAccount(account: string | null | undefined): string {
  const text = String(account ?? '').trim();
  if (!text) return '';
  return text.length <= 4 ? '****' : `****${text.slice(-4)}`;
}

/**
 * Rejects an entry that is not written as a phone number at all, before
 * normalization gets a chance to quietly turn "0912345678abc" into a number.
 */
export function looksLikePhoneNumber(raw: string): boolean {
  return /^[+]?[0-9 ()-]+$/.test(raw.trim());
}

/**
 * A search box's text as it is looked for in stored phone numbers ("0911 22"
 * is 25191122), or null when it is not written as a phone number. Only the
 * digits of "LN-0" would be 251, which is in every number there is.
 */
export function phoneSearchTerm(raw: string): string | null {
  return looksLikePhoneNumber(raw) ? normalizePhone(raw) || null : null;
}

/** A raw entry read as an Ethiopian mobile number, or null if it is not one. */
export function parseEthiopianMobile(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || !looksLikePhoneNumber(trimmed)) return null;
  const normalized = normalizePhone(trimmed);
  return isEthiopianMobile(normalized) ? normalized : null;
}

export function formatDateTime(value: Date | string | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ');
}

/** Guards CSV cells against formula injection when opened in a spreadsheet. */
export function csvCell(value: unknown): string {
  const text = textOf(value);
  // A plain signed number is not a formula; leave it numeric so totals still add up.
  const guarded = /^[=+\-@\t\r]/.test(text) && !/^-\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join(
    '\r\n',
  );
}

/** "3 min ago", "yesterday" — for queues where recency matters more than the exact time. */
export function timeAgo(value: Date | string, now: Date = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (Number.isNaN(seconds)) return '—';
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return formatDateTime(date);
}
