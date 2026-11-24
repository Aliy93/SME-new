/** Reads the first sheet of an uploaded .xlsx as rows of trimmed cell text. */
export interface SpreadsheetReader {
  /** Throws a 400 error when the file is not a readable workbook. */
  rows(data: Uint8Array): string[][];
}

export const SPREADSHEET_READER = Symbol('SpreadsheetReader');
