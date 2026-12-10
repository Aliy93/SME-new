/**
 * Branches and districts. A borrower's home branch decides which staff see
 * them; staff are confined to branches, or to districts (the branches of one).
 */

export type StaffUnitKind = 'BRANCH' | 'DISTRICT';

export interface StaffUnit {
  kind: StaffUnitKind;
  code: string;
}

/** Enough for a manager of several districts; keeps the access token small. */
export const MAX_STAFF_UNITS = 50;

/**
 * A branch code as it is compared: upper case, and without leading zeros when
 * it is a number (the bank writes the same branch as 222 and 0222).
 */
export function branchCodeOf(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const code = String(value)
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d+$)/, '');
  return /^[A-Z0-9][A-Z0-9_-]{0,63}$/.test(code) ? code : null;
}

/**
 * A branch as the bank's list writes it. Core banking names one by its number
 * alone: 132 for ET0010132, 1 for ET0010001 (letters, the bank's number, then
 * four digits for the branch). A code on the list stays, and so does one that
 * fits no branch or several: a guess would show a borrower to the wrong staff.
 */
export function listedBranch(code: string, list: readonly string[]): string {
  if (list.includes(code) || !/^\d{1,4}$/.test(code)) return code;
  const ending = code.padStart(4, '0');
  const [branch, another] = list.filter((c) => /^[A-Z]/.test(c) && c.endsWith(ending));
  return branch !== undefined && another === undefined ? branch : code;
}

export const unitKey = (unit: StaffUnit): string => `${unit.kind}:${unit.code}`;

/** "BRANCH:ADD01,DISTRICT:AA" → units; anything else in the text confines to nothing. */
export function parseUnits(text: string): StaffUnit[] {
  return text.split(',').flatMap((entry) => {
    const [kind, code] = entry.split(':');
    return (kind === 'BRANCH' || kind === 'DISTRICT') && code ? [{ kind, code }] : [];
  });
}

/** The branches of some units: those named, and every branch of a named district. */
export function branchesOfUnits(
  units: readonly StaffUnit[],
  branches: ReadonlyArray<{ code: string; district: string | null }>,
): string[] {
  const named = units.filter((u) => u.kind === 'BRANCH').map((u) => u.code);
  const districts = new Set(units.filter((u) => u.kind === 'DISTRICT').map((u) => u.code));
  const ofDistricts = branches
    .filter((b) => b.district !== null && districts.has(b.district))
    .map((b) => b.code);
  return [...new Set([...named, ...ofDistricts])];
}
