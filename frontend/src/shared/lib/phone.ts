/**
 * Staff sign in with their mobile phone number (the backend's
 * users/domain/sign-in.ts). It is stored as people dial it, 0911223344; any
 * other way of writing it (+251 911 22 33 44, 251911223344, 911223344) is the
 * same number. Ethio Telecom numbers start 09, Safaricom ones 07.
 */

/** A mobile number in the form it is stored and signed in with, or null when it is not one. */
export function signInPhone(raw: string | null | undefined): string | null {
  const text = (raw ?? '').trim();
  if (!text || !/^[+]?[0-9 ()-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  let international = digits;
  if (digits.startsWith('0')) international = `251${digits.slice(1)}`;
  else if (digits.length === 9) international = `251${digits}`;
  return /^251[79]\d{8}$/.test(international) ? `0${international.slice(3)}` : null;
}

/** Does the account sign in with its mobile number (else an old username, or single sign-on)? */
export function signsInWithPhone(username: string | null | undefined): boolean {
  return !!username && signInPhone(username) === username;
}

/** "0911223344" → "0911 22 33 44", the way people read a number out. */
export function spacedPhone(phone: string): string {
  return /^0\d{9}$/.test(phone)
    ? `${phone.slice(0, 4)} ${phone.slice(4, 6)} ${phone.slice(6, 8)} ${phone.slice(8)}`
    : phone;
}

/** How an account's sign-in name is shown: a phone number spaced, an old username as "@name". */
export function signInLabel(username: string | null | undefined): string {
  if (!username) return '—';
  return signsInWithPhone(username) ? spacedPhone(username) : `@${username}`;
}
