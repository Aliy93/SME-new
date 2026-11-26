import { z } from 'zod';
import {
  AmountCell,
  buildWorkbook,
  buildXlsx,
  type XlsxCell,
  type XlsxSheet,
} from '#core/infrastructure/export/xlsx-writer.js';
import { apiSchema, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { toCsv } from '#modules/lending/domain/format.js';
import { centsToDecimal, type Cents } from '#modules/lending/domain/money.js';

/**
 * A downloadable file in the standard envelope (base64, as AppCore's documents
 * are): the BFF streams it to the browser with the given name and type.
 */
export const LendingFileDto = apiSchema(
  'LendingFile',
  z.object({
    filename: z.string(),
    contentType: z.string(),
    content: z.string(),
    size: z.int(),
  }),
);
export type LendingFile = ApiDto<typeof LendingFileDto>;

/** The BOM makes Excel read UTF-8 (Amharic names) correctly. */
const BOM = String.fromCharCode(0xfeff);

/** What an export can be downloaded as. */
export const exportFormat = z.enum(['csv', 'xlsx']).default('csv');
export type ExportFormat = z.infer<typeof exportFormat>;

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const safeName = (name: string): string => name.replace(/[^\w.-]+/g, '_');

/** A table as a CSV or Excel file; `name` is without its extension. */
export function tableFile(
  format: ExportFormat,
  name: string,
  header: readonly string[],
  rows: ReadonlyArray<readonly XlsxCell[]>,
): LendingFile {
  return format === 'xlsx'
    ? binaryFile(safeName(`${name}.xlsx`), XLSX, buildXlsx(header, rows, name))
    : csvFile(`${name}.csv`, header, rows);
}

/** Several tables as one Excel workbook, a sheet each; `name` is without its extension. */
export function workbookFile(name: string, sheets: readonly XlsxSheet[]): LendingFile {
  return binaryFile(safeName(`${name}.xlsx`), XLSX, buildWorkbook(sheets));
}

/** A CSV export (cells guarded against spreadsheet formula injection). */
export function csvFile(
  filename: string,
  header: readonly string[],
  rows: ReadonlyArray<readonly XlsxCell[]>,
): LendingFile {
  const cells = rows.map((row) => row.map((c) => (c instanceof AmountCell ? c.decimal : c)));
  const bytes = Buffer.from(`${BOM}${toCsv([...header], cells)}`, 'utf8');
  return {
    filename: safeName(filename),
    contentType: 'text/csv; charset=utf-8',
    content: bytes.toString('base64'),
    size: bytes.byteLength,
  };
}

/** A stored file (a borrower document) as a download. */
export function binaryFile(filename: string, contentType: string, bytes: Uint8Array): LendingFile {
  return {
    filename,
    contentType,
    content: Buffer.from(bytes).toString('base64'),
    size: bytes.byteLength,
  };
}

/** Cents as an exact amount: a plain decimal in CSV, a formatted number in Excel. */
export const amountCell = (cents: Cents): AmountCell => new AmountCell(centsToDecimal(cents));
