/** Ethiopian phone numbers: stored as 251XXXXXXXXX, dialled as 0XXXXXXXXX. */

/**
 * A normalized Ethiopian number: the 251 country code and exactly nine more
 * digits. Anything else cannot be dialled and must not be stored as if it could.
 */
export function isValidEthiopianPhone(normalized: string): boolean {
  return /^251[0-9]{9}$/.test(normalized);
}

/** A line an SMS can reach: 09 (Ethio Telecom) or 07 (Safaricom). */
export function isEthiopianMobile(normalized: string): boolean {
  return /^251[79][0-9]{8}$/.test(normalized);
}

/** Normalizes Ethiopian numbers to the 251XXXXXXXXX form used as the borrower key. */
export function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('251')) return digits;
  if (digits.startsWith('0')) return `251${digits.slice(1)}`;
  if (digits.length === 9) return `251${digits}`;
  return digits;
}

/** The 251XXXXXXXXX form back to the 0XXXXXXXXX one the SMS gateway addresses. */
export function toLocalPhone(raw: string): string {
  const normalized = normalizePhone(raw);
  if (!isValidEthiopianPhone(normalized)) return String(raw || '').trim();
  return `0${normalized.slice(3)}`;
}
