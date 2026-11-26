import type { Cents } from '#modules/lending/domain/money.js';
import type { RegulatoryRow } from './report-figures.js';

/**
 * The National Bank of Ethiopia's loan return, column for column as the
 * regulator's template has it: the pilot submitted the export as it came out,
 * so the headers and their order are the template's, not ours.
 *
 * What the platform does not keep (gender, zone, woreda, kebele, house number)
 * stays blank rather than guessed: core banking is asked only for what scoring
 * uses, and personal details beyond that are not stored.
 */

/** The single facility type of the return's columns 16–21 a product is reported under. */
export const FACILITY_TYPES = ['PERSONAL', 'WORKING_CAPITAL', 'BNPL', 'REVOLVING', 'MSME', 'OTHER'] as const;
export type FacilityType = (typeof FACILITY_TYPES)[number];

/**
 * A product's facility type, from its name: the rule the pilot reported with.
 * The first match wins, in the order below.
 */
export function facilityType(productName: string): FacilityType {
  const name = productName.toLowerCase();
  if (/\bbnpl\b|buy now,? pay later/.test(name)) return 'BNPL';
  if (/personal|consumer/.test(name)) return 'PERSONAL';
  if (/working|capital/.test(name)) return 'WORKING_CAPITAL';
  if (/revolving|credit limit|overdraft/.test(name)) return 'REVOLVING';
  if (/\bm?smes?\b|micro|small business|enterprise/.test(name)) return 'MSME';
  return 'OTHER';
}

/** Which of the return's identifier columns a typed document of the bank fills. */
export type NbeIdentifier = 'NATIONAL_ID' | 'TIN' | 'OTHER';

export function nbeIdentifier(documentTypeName: string): NbeIdentifier {
  const name = documentTypeName.toLowerCase();
  if (/fayda|national\s*id|\bnid\b|ብሔራዊ/.test(name)) return 'NATIONAL_ID';
  if (/\btin\b|taxpayer|tax\s*(id|identification|number|no)|ግብር/.test(name)) return 'TIN';
  return 'OTHER';
}

export interface NbeIdentifiers {
  nationalId: string;
  tin: string;
  /** Other identifiers the borrower gave; the account the loan was paid to when there are none, as the pilot reported. */
  otherIdNo: string;
}

/** The identifier columns of one borrower, from their approved typed documents (by document type id). */
export function nbeIdentifiers(
  documents: Readonly<Record<string, string>>,
  documentTypes: ReadonlyArray<{ id: string; name: string }>,
  account: string,
): NbeIdentifiers {
  const found: Record<NbeIdentifier, string[]> = { NATIONAL_ID: [], TIN: [], OTHER: [] };
  for (const type of documentTypes) {
    const value = documents[type.id]?.trim();
    if (value) found[nbeIdentifier(type.name)].push(value);
  }
  return {
    nationalId: found.NATIONAL_ID.join('; '),
    tin: found.TIN.join('; '),
    otherIdNo: found.OTHER.join('; ') || account,
  };
}

type Kind = 'text' | 'amount' | 'number';

/** The template's columns, in order; `blank` columns are ones the platform does not keep. */
export const NBE_RETURN_COLUMNS = [
  { key: 'firstName', header: 'First Name', kind: 'text' },
  { key: 'middleName', header: 'Middle Name', kind: 'text' },
  { key: 'lastName', header: 'Last Name', kind: 'text' },
  { key: 'gender', header: 'Gender', kind: 'text', blank: true },
  { key: 'personalIncomeLevel', header: 'Personal Income Level', kind: 'number' },
  { key: 'nationalId', header: 'National ID/Fayda No', kind: 'text' },
  { key: 'tin', header: 'TIN', kind: 'text' },
  { key: 'otherIdNo', header: 'Other ID No', kind: 'text' },
  { key: 'region', header: 'Region', kind: 'text' },
  { key: 'zone', header: 'Zone', kind: 'text', blank: true },
  { key: 'subCity', header: 'Sub-city', kind: 'text' },
  { key: 'woreda', header: 'Woreda', kind: 'text', blank: true },
  { key: 'kebele', header: 'Kebele', kind: 'text', blank: true },
  { key: 'houseNo', header: 'House No', kind: 'text', blank: true },
  { key: 'phoneNo', header: 'Tel. No', kind: 'text' },
  { key: 'PERSONAL', header: 'Personal Loan', kind: 'amount' },
  { key: 'WORKING_CAPITAL', header: 'Working Capital Loan', kind: 'amount' },
  { key: 'BNPL', header: 'Buy Now Pay Later', kind: 'amount' },
  { key: 'REVOLVING', header: 'Revolving Credit', kind: 'amount' },
  { key: 'MSME', header: 'MSME Loans', kind: 'amount' },
  { key: 'OTHER', header: 'Other', kind: 'amount' },
  { key: 'applicationAmount', header: 'Application Amount', kind: 'amount' },
  { key: 'purposeOfLoan', header: 'Purpose of Loan', kind: 'text' },
  { key: 'loanAccountRefNo', header: 'Loan Account Ref No', kind: 'text' },
  { key: 'approvedAmount', header: 'Approved/Disbursed Amount', kind: 'amount' },
  { key: 'disbursementDate', header: 'Disbursement Date', kind: 'text' },
  { key: 'repaymentFrequency', header: 'Repayment Frequency', kind: 'text' },
  { key: 'durationDays', header: 'Duration (Days)', kind: 'number' },
  { key: 'outstandingBalance', header: 'Outstanding Balance', kind: 'amount' },
  { key: 'settlementDate', header: 'Settlement Date', kind: 'text' },
  { key: 'classification', header: 'Loan Status/Classification', kind: 'text' },
  { key: 'loanCycle', header: 'Loan Cycle', kind: 'number' },
  { key: 'interestRate', header: 'Interest Rate', kind: 'text' },
  { key: 'serviceCharge', header: 'Service Charge', kind: 'text' },
  { key: 'creditScore', header: 'Credit Score', kind: 'number' },
] as const satisfies ReadonlyArray<{ key: string; header: string; kind: Kind; blank?: boolean }>;

export type NbeReturnKey = (typeof NBE_RETURN_COLUMNS)[number]['key'];

/** One value of the return: text, a count, or an amount in cents. Null leaves the cell empty. */
export type NbeReturnValue =
  | { kind: 'text'; value: string }
  | { kind: 'number'; value: number | null }
  | { kind: 'amount'; value: Cents | null };

/** One facility of the return. The facility-type columns are filled for its own type only. */
export function nbeReturnRow(
  row: RegulatoryRow,
  identifiers: NbeIdentifiers,
): Array<{ key: NbeReturnKey; value: NbeReturnValue }> {
  const facility = row.facility;
  const text: Partial<Record<NbeReturnKey, string>> = {
    firstName: row.firstName,
    middleName: row.middleName,
    lastName: row.lastName,
    ...identifiers,
    region: row.region,
    subCity: row.city,
    phoneNo: row.phoneNumber,
    // The register has no field for it; the product is what the loan was for.
    purposeOfLoan: row.product,
    loanAccountRefNo: row.loanNumber,
    disbursementDate: row.disbursementDate,
    repaymentFrequency: row.repaymentFrequency,
    settlementDate: row.settlementDate ?? '',
    classification: row.classification,
    interestRate: row.interestRate,
    serviceCharge: row.serviceCharge,
  };
  const amount: Partial<Record<NbeReturnKey, Cents>> = {
    [facility]: row.approvedAmount,
    applicationAmount: row.applicationAmount,
    approvedAmount: row.approvedAmount,
    outstandingBalance: row.outstanding,
  };
  const number: Partial<Record<NbeReturnKey, number | null>> = {
    personalIncomeLevel: row.monthlyIncome,
    durationDays: row.durationDays,
    loanCycle: row.loanCycle,
    creditScore: row.creditScore,
  };
  return NBE_RETURN_COLUMNS.map((c): { key: NbeReturnKey; value: NbeReturnValue } => {
    if (c.kind === 'amount') return { key: c.key, value: { kind: 'amount', value: amount[c.key] ?? null } };
    if (c.kind === 'number') return { key: c.key, value: { kind: 'number', value: number[c.key] ?? null } };
    return { key: c.key, value: { kind: 'text', value: text[c.key] ?? '' } };
  });
}
