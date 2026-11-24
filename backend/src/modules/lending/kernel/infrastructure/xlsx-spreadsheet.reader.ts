import { Injectable } from '@nestjs/common';
import { SpreadsheetError } from '#modules/lending/domain/errors.js';
import type { SpreadsheetReader } from '../application/ports/spreadsheet-reader.port.js';
import { XlsxError, readXlsxRows } from './xlsx-reader.js';

/** The built-in .xlsx reader (no third-party parser, bounded inflate). */
@Injectable()
export class XlsxSpreadsheetReader implements SpreadsheetReader {
  rows(data: Uint8Array): string[][] {
    try {
      return readXlsxRows(data);
    } catch (error) {
      if (error instanceof XlsxError) throw new SpreadsheetError(error.message);
      throw new SpreadsheetError('The file could not be read.');
    }
  }
}
