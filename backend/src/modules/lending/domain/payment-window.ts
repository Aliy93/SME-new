/**
 * How long a wallet payment is treated as in flight after it is started: the
 * loan takes no second payment meanwhile, and the borrower's screen waits for
 * the confirmation. One value for both, so nobody is told to wait while the
 * server would already take another payment, or the other way round.
 *
 * Two minutes because that is when the gateway confirms: in the pilot (Loan,
 * snapshot of 6 November 2026) 6,250 of 6,256 confirmed payments arrived within
 * two minutes, and every refused one within 90 seconds. A cancelled PIN sends
 * nothing at all, so a borrower who cancels waits out the rest of this window.
 *
 * It is not a deadline for the gateway: a confirmation that arrives later is
 * still applied.
 */
export const PAYMENT_WINDOW_MINUTES = 2;
