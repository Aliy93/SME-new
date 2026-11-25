import { z } from 'zod';
import { branchCodeOf } from '#modules/lending/domain/branches.js';
import { isoToDay, today, type Day } from '#modules/lending/domain/business-date.js';
import { parseEthiopianMobile } from '#modules/lending/domain/format.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';

/**
 * Request shapes shared by the lending controllers. Shape and coercion only:
 * the business rules live in the domain and are checked again when an
 * approved change is applied.
 */

/** Record ids (cuid, as the SME tables use). */
export const LendingId = z.string().trim().min(1).max(40);

/**
 * A boolean from JSON or a form. `z.coerce.boolean()` is not usable: it runs
 * `Boolean(value)`, so the string "false" would become true.
 */
export const formBoolean = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0', 'on', 'off'])])
  .transform((v) => v === true || v === 'true' || v === '1' || v === 'on');

/** An amount as entered: positive, at most two decimals; kept as text. */
export const amountText = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => parseUserAmount(v) !== null, 'Enter a positive amount with at most two decimals.');

/** Non-negative decimal text with up to six places (rates, fees). */
export const decimalText = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d{1,6})?$/.test(v), 'Must be a non-negative number with at most 6 decimals.');

export const reference = z
  .string()
  .trim()
  .min(3, 'Enter a reference.')
  .max(60)
  .regex(/^[\w./:-]+$/, 'References use letters, digits and . / : - _ only.');

export const reason = z.string().trim().min(5, 'Give a reason.').max(1000);

/** A branch (or district) code, in the form they are compared in. */
export const branchCode = z
  .string()
  .max(64)
  .transform((v) => branchCodeOf(v) ?? '')
  .refine((v) => v.length > 0, 'Choose a branch from the list.');

/** Stored in the 251XXXXXXXXX form, whatever was typed. */
export const ethiopianMobile = z
  .string()
  .trim()
  .transform((v) => parseEthiopianMobile(v) ?? '')
  .refine((v) => v.length > 0, 'Enter an Ethiopian mobile number, such as 0911223344.');

/** A file in a JSON body (base64), as AppCore carries files; 5 MB, checked by its content when stored. */
export const ReceiptFile = z
  .object({ name: z.string().trim().min(1).max(255), content: z.string().max(8_000_000) })
  .transform((f) => ({ name: f.name, bytes: new Uint8Array(Buffer.from(f.content, 'base64')) }));

/** YYYY-MM-DD, kept as text (an approval payload is JSON). */
export const isoDate = z.iso.date();

/** YYYY-MM-DD → business day. */
export const isoDay = z.iso.date().transform((v): Day => isoToDay(v));

/** A date range defaulting to the last `days` days, ending today. */
export function dayRange(days = 30) {
  return z
    .object({ from: isoDay.optional(), to: isoDay.optional() })
    .transform(({ from, to }) => {
      const end = to ?? today();
      return { from: from ?? end - days, to: end };
    });
}

export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(30),
});
