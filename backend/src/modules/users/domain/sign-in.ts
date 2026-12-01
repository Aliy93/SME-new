import { isEthiopianMobile, normalizePhone } from '#core/domain/phone.js';

/**
 * Staff sign in with their mobile phone number, as in Gebeya. The number is
 * kept once, in the form people dial it (0911223344), and is the account's
 * sign-in name; any other way of writing it (+251 911 22 33 44, 251911223344,
 * 911223344) finds the same account.
 */

export const SIGN_IN_PHONE_MESSAGE =
  'Enter an Ethiopian mobile number (09… or 07…), e.g. 0911223344.';

/** A mobile number in the form it is stored and signed in with, or null when it is not one. */
export function signInPhone(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim();
  // Written as a phone number at all: "0911abc" is not quietly read as 0911.
  if (!text || !/^[+]?[0-9 ()-]+$/.test(text)) return null;
  const normalized = normalizePhone(text);
  return isEthiopianMobile(normalized) ? `0${normalized.slice(3)}` : null;
}

/**
 * The account a typed sign-in name points at: a mobile number in its stored
 * form, else the name as typed. An account made before phone sign-in keeps
 * its old username until an administrator gives it a mobile number.
 */
export function signInName(raw: string): string {
  return signInPhone(raw) ?? raw.trim().toLowerCase();
}

/** Signs the account in with a mobile number (false: an old username, or an external account). */
export function signsInWithPhone(username: string): boolean {
  return signInPhone(username) === username;
}
