/** Display helpers of the lending screens (no data access). */

/** "251911223344" → "0911 22 33 44": the way people read a number out. */
export function displayPhone(phone: string | null | undefined): string {
  if (!phone) return '—';
  const digits = phone.replace(/\D/g, '');
  const local = digits.startsWith('251') && digits.length === 12 ? `0${digits.slice(3)}` : digits;
  return local.length === 10
    ? `${local.slice(0, 4)} ${local.slice(4, 6)} ${local.slice(6, 8)} ${local.slice(8)}`
    : local;
}

/** An account number with all but its last four digits hidden. */
export function maskAccount(account: string | null | undefined): string {
  if (!account) return '—';
  return account.length <= 4
    ? '****'
    : `${'*'.repeat(Math.max(4, account.length - 4))}${account.slice(-4)}`;
}

/** "PENDING_DISBURSEMENT" → "Pending disbursement", for a status with no translation yet. */
export function humanize(code: string): string {
  const text = code
    .replace(/[_.-]+/g, ' ')
    .trim()
    .toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Today as YYYY-MM-DD in the viewer's zone (default of a date filter). */
export function isoToday(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A share as a percentage ("12.5%"), or "—" when there is nothing to divide by. */
export function percentOf(part: number, whole: number, digits = 1): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(digits)}%` : '—';
}
