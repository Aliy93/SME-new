import { toCsv } from '#modules/lending/domain/format.js';
import { centsToDecimal, type Cents } from '#modules/lending/domain/money.js';
import { EndpointResponse } from './endpoint.js';

/** A CSV download. The BOM makes Excel read UTF-8 (Amharic names) correctly. */
const BOM = String.fromCharCode(0xfeff);

export function csvResponse(filename: string, header: string[], rows: unknown[][]) {
  const safeName = filename.replace(/[^\w.-]+/g, '_');
  return new EndpointResponse(`${BOM}${toCsv(header, rows)}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${safeName}"`,
      'Cache-Control': 'no-store',
    },
  });
}

/** Cents as a plain decimal cell. */
export function amountCell(cents: Cents) {
  return centsToDecimal(cents);
}
