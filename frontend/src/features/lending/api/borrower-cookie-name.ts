/**
 * The cookie holding the sealed borrower session id. `__Host-` in production:
 * HTTPS only, this host only, and no sibling host can plant one. (Its own file
 * because proxy.ts reads it too.)
 */
export const BORROWER_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-sme.borrower' : 'sme.borrower';
