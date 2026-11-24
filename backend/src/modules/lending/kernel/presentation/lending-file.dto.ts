import { z } from 'zod';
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

/** A CSV export (cells guarded against spreadsheet formula injection). */
export function csvFile(filename: string, header: string[], rows: unknown[][]): LendingFile {
  const bytes = Buffer.from(`${BOM}${toCsv(header, rows)}`, 'utf8');
  return {
    filename: filename.replace(/[^\w.-]+/g, '_'),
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

/** Cents as a plain decimal cell. */
export const amountCell = (cents: Cents): string => centsToDecimal(cents);
