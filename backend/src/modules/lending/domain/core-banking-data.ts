import { branchCodeOf } from './branches.js';
import { textOf } from './validation.js';

/**
 * What core banking tells the lending module, in its terms. The services are
 * not consistent in envelope or date format; the parsers below accept every
 * shape the bank has been seen to answer with.
 */

export interface CbsAccount {
  accountNumber: string;
  /** The account holder's name, as the bank records it. */
  accountName: string | null;
  status: string | null;
}

/**
 * The outcome of one disbursement instruction. Three-valued on purpose: a
 * timeout or a 5xx leaves us not knowing whether the money moved, and guessing
 * either way is how a borrower ends up owing a loan they never got, or getting
 * paid twice. UNKNOWN attempts wait for an operator to check core banking.
 */
export type DisbursementOutcomeKind = 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';

export interface DisbursementCallResult {
  outcome: DisbursementOutcomeKind;
  reference: string | null;
  httpStatus: number | null;
  responseBody: string | null;
  errorMessage: string | null;
  /**
   * False only when the request provably never left the platform (the payout
   * service is not configured, or the connection was refused before anything
   * was sent): then no money can have moved. Otherwise even a refusal may
   * have paid, which reconciliation finds out.
   */
  sent?: boolean;
}

/** Account-list answer → usable accounts (closed, dormant and blocked ones dropped). */
export function parseAccounts(json: unknown): CbsAccount[] {
  const details = (json as { details?: unknown } | null)?.details;
  const list = Array.isArray(details) ? details : [];
  return list
    .map((item) => {
      const record = (item ?? {}) as Record<string, unknown>;
      const number = record.AccountNumber ?? record.accountNumber ?? '';
      return {
        accountNumber: (typeof number === 'string' || typeof number === 'number' ? String(number) : '').trim(),
        accountName: (record.Name ?? record.accountName ?? null) as string | null,
        status: (record.Status ?? record.status ?? null) as string | null,
      };
    })
    .filter((a) => /^[0-9A-Za-z-]{4,34}$/.test(a.accountNumber))
    .filter((a) => !a.status || !/closed|dormant|blocked|inactive/i.test(a.status));
}

/** Disbursement answer → the bank's transaction reference, when it gave one. */
export function disbursementReference(json: unknown): string | null {
  const record = fieldsOf(json);
  const reference = textOf(record.transactionId ?? record.transactionid ?? record.transaction_id).trim();
  return reference && !/^(null|undefined|none|0)$/i.test(reference) ? reference : null;
}

/** What a disbursement answer means, and why when it is not a confirmed payment. */
export interface DisbursementAnswer {
  outcome: DisbursementOutcomeKind;
  reference: string | null;
  message: string | null;
}

const PAID_STATUS = /^(success|successful|succeeded|complete|completed|ok)$/i;
const REFUSED_STATUS =
  /^(fail|failed|failure|reject|rejected|decline|declined|refused|denied|invalid|unauthori[sz]ed|forbidden)$/i;
/** Answers that do not say whether the instruction was carried out: timed out, or a duplicate of one already sent. */
const AMBIGUOUS_CLIENT_STATUS = new Set([408, 409]);

/**
 * Reads the bank's answer to a payout. The HTTP status alone proves nothing:
 * the bank's middleware answers HTTP 200 with the failure in the body
 * (`{"status":"Error","status_code":500,"message":"External API Call Failed"}`,
 * seen in the pilot). So:
 *
 *  - paid needs a success status **and** the bank's transaction reference;
 *  - failed needs a clear refusal (a 4xx, or a status such as Failed or
 *    Rejected) with no reference;
 *  - anything else is unknown, for an operator to check in core banking. A 5xx,
 *    in the status line or in the body, says the middleware lost track of the
 *    transfer, not that it was not made.
 */
export function readDisbursementAnswer(httpStatus: number, body: unknown): DisbursementAnswer {
  const record = fieldsOf(body);
  const reference = disbursementReference(body);
  const status = textOf(record.status ?? record.Status).trim();
  const code = answerCode(record);
  const said = [
    status && `status "${status}"`,
    code !== null && code !== httpStatus && `code ${code}`,
    textOf(record.message ?? record.Message).trim(),
  ]
    .filter(Boolean)
    .join(', ');
  const answer = (outcome: DisbursementOutcomeKind, reason: string): DisbursementAnswer => ({
    outcome,
    reference,
    message: outcome === 'SUCCEEDED' ? null : `${reason}${said ? ` (${said})` : ''}.`.slice(0, 1000),
  });

  if (httpStatus < 200 || httpStatus >= 300) {
    const refused = httpStatus >= 400 && httpStatus < 500 && !AMBIGUOUS_CLIENT_STATUS.has(httpStatus) && !reference;
    return answer(refused ? 'FAILED' : 'UNKNOWN', `Core banking responded ${httpStatus}`);
  }
  const codeSaysPaid = code === null || (code >= 200 && code < 300);
  if (PAID_STATUS.test(status) && codeSaysPaid) {
    return reference
      ? answer('SUCCEEDED', '')
      : answer('UNKNOWN', 'Core banking reported success without a transaction reference');
  }
  const codeRefuses = code !== null && code >= 400 && code < 500 && !AMBIGUOUS_CLIENT_STATUS.has(code);
  const statusRefuses = REFUSED_STATUS.test(status) && (code === null || code < 500);
  if ((codeRefuses || statusRefuses) && !PAID_STATUS.test(status) && !reference) {
    return answer('FAILED', 'Core banking refused the payout');
  }
  return answer(
    'UNKNOWN',
    Object.keys(record).length
      ? 'Core banking’s answer does not say that the payout was made'
      : 'Core banking’s answer could not be read',
  );
}

/** The fields of a JSON object; none for a list, text or an empty body. */
function fieldsOf(json: unknown): Record<string, unknown> {
  return json !== null && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
}

/** The status code in the body of an answer, when it carries one. */
function answerCode(record: Record<string, unknown>): number | null {
  const text = textOf(record.status_code ?? record.statusCode ?? record.StatusCode ?? record.code).trim();
  return /^[0-9]{3}$/.test(text) ? Number(text) : null;
}

/** What the customer-information service says about an account holder. Only what scoring uses is kept. */
export interface CbsCustomerInfo {
  netMonthlyIncome: number | null;
  /** YYYY-MM-DD, or null when missing or unreadable. */
  dateOfBirth: string | null;
  accountOpeningDate: string | null;
  occupation: string | null;
  region: string | null;
  city: string | null;
  /** The branch that keeps the account. */
  branchCode: string | null;
}

export interface CbsStatementLine {
  /** YYYY-MM-DD */
  date: string | null;
  credit: number;
  debit: number;
  balance: number | null;
  /** Who the money came from or went to, as the bank describes it. */
  counterparty: string | null;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * A core-banking date as YYYY-MM-DD. The services are not consistent: the same
 * bank answers with 20250104, 2025-01-04, 04 JAN 25 and 04-JAN-2025.
 */
export function parseCbsDate(value: unknown): string | null {
  const text = textOf(value)
    .trim()
    .toUpperCase();
  if (!text) return null;
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = text.match(/^(\d{4})-?(\d{2})-?(\d{2})/))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = text.match(/^(\d{1,2})[\s/-]([A-Z]{3})[A-Z]*[\s/-](\d{2}|\d{4})$/))) {
    const month = MONTHS.indexOf(match[2]!);
    if (month === -1) return null;
    y = Number(match[3]);
    // A two-digit year that would be in the future is last century: "15 MAR 90" is a birth date in 1990.
    if (y < 100) y += 2000 + y > new Date().getUTCFullYear() ? 1900 : 2000;
    [m, d] = [month + 1, Number(match[1])];
  } else if ((match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    return null;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return date.toISOString().slice(0, 10);
}

function cbsNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = textOf(value).replace(/[^0-9.-]+/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function cbsText(value: unknown): string | null {
  const text = textOf(value)
    .trim()
    .replace(/\s+/g, ' ');
  return text ? text.slice(0, 80) : null;
}

/** The fields of a customer-information response, whichever envelope it arrives in. */
export function parseCustomerInfo(json: unknown): CbsCustomerInfo {
  const root = (json ?? {}) as Record<string, unknown>;
  const detail = (root.detail ?? root.details ?? root) as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys)
      if (detail?.[key] !== undefined && detail[key] !== null) return detail[key];
    return null;
  };
  return {
    netMonthlyIncome: cbsNumber(pick('NetMonthlyIncome', 'netMonthlyIncome')),
    dateOfBirth: parseCbsDate(pick('DateOfBirth', 'dateOfBirth')),
    accountOpeningDate: parseCbsDate(pick('AccountOpeningDate', 'accountOpeningDate')),
    occupation: cbsText(pick('Occupation', 'occupation')),
    region: cbsText(pick('ResidenceRegion', 'residenceRegion', 'Region')),
    city: cbsText(pick('City', 'city')),
    branchCode: branchCodeOf(pick('Branchcode', 'BranchCode', 'branchCode', 'branchcode')),
  };
}

/** The lines of a statement response, whichever envelope it arrives in. */
export function parseStatement(json: unknown): CbsStatementLine[] {
  const root = (json ?? {}) as Record<string, unknown>;
  const details = (root.details ?? root.detail ?? root) as Record<string, unknown>;
  const rows = details?.statementDetails ?? root.statementDetails;
  if (!Array.isArray(rows)) return [];
  return rows.map((raw) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    return {
      date: parseCbsDate(row.ValueDate ?? row.valueDate ?? row.BookDate ?? row.bookDate),
      credit: Math.max(0, cbsNumber(row.Credit ?? row.credit) ?? 0),
      debit: Math.abs(cbsNumber(row.Debit ?? row.debit) ?? 0),
      balance: cbsNumber(row.ClosingBalance ?? row.closingBalance),
      counterparty: cbsText(
        row.Reference ??
          row.reference ??
          row.Narrative ??
          row.narrative ??
          row.Description ??
          row.description,
      ),
    };
  });
}
