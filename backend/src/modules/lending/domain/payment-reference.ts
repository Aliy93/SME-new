/**
 * References that identify money: the bank's FT number for a transfer or a
 * wallet payment, a teller's slip number for cash, a cheque number. One
 * reference is one sum of money, however it was recorded, so it settles one
 * payment once.
 */

/** A core banking transaction: FT, five digits (year and day), five characters. */
const BANK_REFERENCE = /^FT[0-9]{5}[A-Z0-9]{5}$/;

/** References are compared without case or spaces: "ft 26330 abcde" is "FT26330ABCDE". */
export function normalizeReference(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, '').toUpperCase();
}

export const isBankReference = (value: string | null | undefined): boolean =>
  BANK_REFERENCE.test(normalizeReference(value));

export const BANK_REFERENCE_HINT =
  'Enter the bank’s FT reference: FT, five digits and five letters or digits, such as FT26330ABCDE.';

/** How money that did not come through the wallet reached the bank. */
export const PAYMENT_SOURCES = ['CASH', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;
export type PaymentSource = (typeof PAYMENT_SOURCES)[number];

export const PAYMENT_SOURCE_LABELS: Record<PaymentSource, string> = {
  CASH: 'Cash at a branch',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
  OTHER: 'Another channel',
};

export const isPaymentSource = (value: unknown): value is PaymentSource =>
  (PAYMENT_SOURCES as readonly unknown[]).includes(value);

/** Why a reference does not fit the way the money came in; null when it does. */
export function referenceProblem(source: PaymentSource, reference: string): string | null {
  if (source === 'BANK_TRANSFER' && !isBankReference(reference)) return BANK_REFERENCE_HINT;
  return null;
}
