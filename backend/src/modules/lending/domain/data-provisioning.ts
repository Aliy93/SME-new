import type { FieldIssue } from '#core/domain/errors/app-error.js';
import { SpreadsheetError, type ReadWorkbook } from './errors.js';
import { containsMarkup } from '#core/domain/plain-text.js';
import { normalizePhone, isValidEthiopianPhone } from './format.js';
import { normalizeFieldName } from './scoring.js';
import { checkOneOf, Issues } from './validation.js';

/**
 * Borrower data a provider uploads for scoring: a declared set of columns, one
 * of which identifies the borrower by phone number, then rows from a
 * spreadsheet or CSV.
 *
 * Each row is validated against the declaration before anything is stored —
 * numbers must be numbers, dates must be dates, the identifier must be a real
 * phone number — and rejected rows are reported back individually rather than
 * silently coerced. The previous import turned any non-numeric text into NaN
 * and stored it.
 */

export const DATA_COLUMN_TYPES = ['string', 'number', 'date'] as const;

export type DataColumnType = (typeof DATA_COLUMN_TYPES)[number];

export interface DataColumn {
  name: string;
  type: DataColumnType;
  isIdentifier: boolean;
  /**
   * The values a text column may hold, as the provider writes them (as in
   * Gebeya's data types). An upload is checked against them and scoring rules
   * pick from them. None: any text.
   */
  options?: string[];
}

export interface DataSetDefinition {
  name: string;
  columns: DataColumn[];
}

export const MAX_COLUMN_OPTIONS = 100;
const MAX_OPTION_LENGTH = 100;

function optionIssues(column: DataColumn): FieldIssue[] {
  const issues = new Issues();
  const options = column.options ?? [];
  if (!Array.isArray(options)) return [{ field: 'options', message: 'List the values.' }];
  if (options.length === 0) return [];
  if (column.isIdentifier)
    issues.add('options', 'The identifier is a phone number: it has no list of values.');
  else if (column.type !== 'string')
    issues.add('options', 'Only a text column has a list of values.');
  if (options.length > MAX_COLUMN_OPTIONS)
    issues.add('options', `At most ${MAX_COLUMN_OPTIONS} values.`);
  const seen = new Set<string>();
  options.forEach((option, index) => {
    const text = typeof option === 'string' ? option.trim() : '';
    if (!text) issues.add(['options', index], 'A value cannot be empty.');
    else if (text.length > MAX_OPTION_LENGTH)
      issues.add(['options', index], `Use at most ${MAX_OPTION_LENGTH} characters.`);
    else if (containsMarkup(text))
      issues.add(['options', index], 'A value cannot contain HTML or script markup.');
    if (seen.has(text.toLowerCase())) issues.add(['options', index], `"${text}" is listed twice.`);
    seen.add(text.toLowerCase());
  });
  return issues.list;
}

function columnIssues(column: DataColumn): FieldIssue[] {
  const issues = new Issues();
  const name = typeof column.name === 'string' ? column.name.trim() : '';
  if (!name) issues.add('name', 'Name the column.');
  else if (name.length > 60) issues.add('name', 'Use at most 60 characters.');
  checkOneOf(issues, 'type', column.type, DATA_COLUMN_TYPES);
  if (typeof column.isIdentifier !== 'boolean') issues.add('isIdentifier', 'Choose yes or no.');
  issues.list.push(...optionIssues(column));
  return issues.list;
}

/** A column as it is kept: names and values trimmed, no empty list of values. */
export function cleanColumn(column: DataColumn): DataColumn {
  const options = (column.options ?? [])
    .map((o) => (typeof o === 'string' ? o.trim() : o))
    .filter((o) => o !== '');
  return {
    name: typeof column.name === 'string' ? column.name.trim() : column.name,
    type: column.type,
    isIdentifier: column.isIdentifier,
    ...(options.length ? { options } : {}),
  };
}

/** Everything wrong with a data set declaration. */
export function dataSetIssues(config: DataSetDefinition): FieldIssue[] {
  const issues = new Issues();
  const name = typeof config.name === 'string' ? config.name.trim() : '';
  if (name.length < 2) issues.add('name', 'Name the data set.');
  else if (name.length > 80) issues.add('name', 'Use at most 80 characters.');
  if (config.columns.length < 2) {
    issues.add('columns', 'Declare the identifier and at least one data column.');
  }
  if (config.columns.length > 60) issues.add('columns', 'At most 60 columns.');
  config.columns.forEach((column, index) => issues.addAll(['columns', index], columnIssues(column)));
  if (config.columns.filter((c) => c.isIdentifier).length !== 1) {
    issues.add('columns', 'Mark exactly one column as the phone-number identifier.');
  }
  const seen = new Set<string>();
  config.columns.forEach((column, index) => {
    const key = normalizeFieldName(column.name);
    if (!key) issues.add(['columns', index, 'name'], 'Use letters or digits in the name.');
    if (seen.has(key)) issues.add(['columns', index, 'name'], 'Column names must be unique.');
    seen.add(key);
  });
  return issues.list;
}

/** Stored columns (JSON); an unreadable declaration reads as none. */
export function parseColumns(raw: string): DataColumn[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const columns = parsed.map((c: Record<string, unknown>) =>
      cleanColumn({
        name: typeof c?.name === 'string' ? c.name.trim() : '',
        type: c?.type as DataColumnType,
        isIdentifier: c?.isIdentifier === true || c?.isIdentifier === 'true',
        options: Array.isArray(c?.options)
          ? (c.options as unknown[]).filter((o): o is string => typeof o === 'string')
          : [],
      }),
    );
    return columns.every((c) => columnIssues(c).length === 0) ? columns : [];
  } catch {
    return [];
  }
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DATA_ROWS = 50_000;

/** A small, strict CSV reader: quoted fields, doubled quotes, CRLF. */
export function readCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_DATA_ROWS + 1) break;
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export interface RowRejection {
  row: number;
  reason: string;
}

export interface ParsedUpload {
  totalRows: number;
  accepted: { borrowerKey: string; data: Record<string, string | number> }[];
  rejections: RowRejection[];
}

export class UploadError extends Error {}

function isValidDate(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

/** The rows of an .xlsx or .csv file, header first. */
function readRows(bytes: Uint8Array, fileName: string, readWorkbook: ReadWorkbook): string[][] {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new UploadError('The file is larger than 10 MB.');
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith('.xlsx')) return readWorkbook(bytes);
    if (lower.endsWith('.csv'))
      return readCsvRows(new TextDecoder('utf-8').decode(bytes).replace(/^\u{FEFF}/u, ''));
    throw new UploadError('Upload an .xlsx or .csv file.');
  } catch (error) {
    if (error instanceof UploadError) throw error;
    if (error instanceof SpreadsheetError) throw new UploadError(error.message);
    throw new UploadError('The file could not be read.');
  }
}

/** "Retail, Food, Services" (the first few of a long list). */
function listOf(options: readonly string[]): string {
  return options.length > 8 ? `${options.slice(0, 8).join(', ')}, …` : options.join(', ');
}

export function parseUpload(
  bytes: Uint8Array,
  fileName: string,
  columns: DataColumn[],
  readWorkbook: ReadWorkbook,
): ParsedUpload {
  const rows = readRows(bytes, fileName, readWorkbook);
  if (rows.length < 2) throw new UploadError('The file has a header row but no data.');
  if (rows.length - 1 > MAX_DATA_ROWS)
    throw new UploadError(`At most ${MAX_DATA_ROWS.toLocaleString()} rows per upload.`);

  const header = rows[0]!.map((h) => normalizeFieldName(h));
  const indexOf = new Map<string, number>();
  for (const column of columns) {
    const index = header.indexOf(normalizeFieldName(column.name));
    if (index === -1) throw new UploadError(`The file has no "${column.name}" column.`);
    indexOf.set(column.name, index);
  }
  const identifier = columns.find((c) => c.isIdentifier);
  if (!identifier) throw new UploadError('This data set has no identifier column.');

  const accepted: ParsedUpload['accepted'] = [];
  const rejections: RowRejection[] = [];
  const seen = new Map<string, number>();

  rows.slice(1).forEach((cells, offset) => {
    const rowNumber = offset + 2;
    const rawId = (cells[indexOf.get(identifier.name)!] ?? '').trim();
    const phone = normalizePhone(rawId);
    if (!/^[+]?[0-9 ()-]+$/.test(rawId) || !isValidEthiopianPhone(phone)) {
      rejections.push({
        row: rowNumber,
        reason: `"${rawId.slice(0, 30)}" is not a valid phone number.`,
      });
      return;
    }
    if (seen.has(phone)) {
      rejections.push({
        row: rowNumber,
        reason: `Duplicate of row ${seen.get(phone)} for the same borrower.`,
      });
      return;
    }

    const data: Record<string, string | number> = {};
    for (const column of columns) {
      const value = (cells[indexOf.get(column.name)!] ?? '').trim();
      if (column.isIdentifier) {
        data[column.name] = phone;
        continue;
      }
      if (value === '') continue;
      if (containsMarkup(value)) {
        rejections.push({
          row: rowNumber,
          reason: `${column.name} contains HTML or script markup.`,
        });
        return;
      }
      if (column.type === 'number') {
        const text = value.replace(/,/g, '');
        if (!/^-?\d+(\.\d+)?$/.test(text)) {
          rejections.push({
            row: rowNumber,
            reason: `${column.name} must be a number (got "${value.slice(0, 30)}").`,
          });
          return;
        }
        data[column.name] = Number(text);
      } else if (column.type === 'date') {
        if (!isValidDate(value)) {
          rejections.push({
            row: rowNumber,
            reason: `${column.name} must be a date as YYYY-MM-DD.`,
          });
          return;
        }
        data[column.name] = value;
      } else if (column.options?.length) {
        // Kept as the list writes it, so a rule matches however the cell was typed.
        const listed = column.options.find((o) => o.toLowerCase() === value.toLowerCase());
        if (!listed) {
          rejections.push({
            row: rowNumber,
            reason: `${column.name} must be one of ${listOf(column.options)} (got "${value.slice(0, 30)}").`,
          });
          return;
        }
        data[column.name] = listed;
      } else {
        data[column.name] = value.slice(0, 500);
      }
    }

    seen.set(phone, rowNumber);
    accepted.push({ borrowerKey: phone, data });
  });

  return { totalRows: rows.length - 1, accepted, rejections };
}

// ── Reading the columns of a sample file ─────────────────────────────────────

/** Rows looked at to guess a column's type. */
const SAMPLE_ROWS = 200;
/** A text column with at most this many different values offers them as its list. */
const MAX_SEEN_VALUES = 20;
const PHONE_HEADER = /^(phone|phonenumber|mobile|mobilenumber|msisdn|telephone|tel|customerphone)$/;

export interface SampleColumn extends DataColumn {
  /** The different values of a text column in the sample (a list to offer), or none. */
  seen: string[];
}

/**
 * The columns of a sample file, as Gebeya reads them from a data type's
 * sample: the header row names them, a few rows guess each type (number when
 * every value is one, date when every value is YYYY-MM-DD) and the phone
 * column is marked as the identifier. Nothing is stored.
 */
export function readSampleColumns(
  bytes: Uint8Array,
  fileName: string,
  readWorkbook: ReadWorkbook,
): { columns: SampleColumn[]; sampledRows: number } {
  const rows = readRows(bytes, fileName, readWorkbook);
  if (rows.length === 0 || rows[0]!.every((h) => !h.trim())) {
    throw new UploadError('The file has no header row.');
  }
  const sample = rows.slice(1, 1 + SAMPLE_ROWS);
  const taken = new Set<string>();
  const read = rows[0]!.slice(0, 60).map((header, index) => {
    const base = header.trim().slice(0, 56) || `Column ${index + 1}`;
    let name = header.trim().slice(0, 60) || `Column ${index + 1}`;
    for (let n = 2; taken.has(normalizeFieldName(name)); n += 1) name = `${base} ${n}`;
    taken.add(normalizeFieldName(name));
    const values = sample.map((cells) => (cells[index] ?? '').trim()).filter(Boolean);
    const every = (test: (value: string) => boolean) => values.length > 0 && values.every(test);
    return {
      name,
      values,
      phones: every((v) => /^[+]?[0-9 ()-]+$/.test(v) && isValidEthiopianPhone(normalizePhone(v))),
      numbers: every((v) => /^-?\d+(\.\d+)?$/.test(v.replace(/,/g, ''))),
      dates: every(isValidDate),
    };
  });
  // The identifier: a column named like a phone number, else the first holding only phone numbers.
  const identifier =
    read.find(
      (c) => PHONE_HEADER.test(normalizeFieldName(c.name)) && (c.phones || c.values.length === 0),
    ) ?? read.find((c) => c.phones);
  const columns = read.map((c): SampleColumn => {
    if (c === identifier) return { name: c.name, type: 'string', isIdentifier: true, seen: [] };
    const type: DataColumnType = c.numbers ? 'number' : c.dates ? 'date' : 'string';
    const distinct = [
      ...new Map(
        c.values
          .filter((v) => !containsMarkup(v))
          .map((v) => [v.toLowerCase(), v.slice(0, MAX_OPTION_LENGTH)]),
      ).values(),
    ].sort((a, b) => a.localeCompare(b));
    return {
      name: c.name,
      type,
      isIdentifier: false,
      seen: type === 'string' && distinct.length <= MAX_SEEN_VALUES ? distinct : [],
    };
  });
  return { columns, sampledRows: sample.length };
}

// ── Changing a data set the scoring model reads ──────────────────────────────

/** A rule of the provider's scoring model, as far as its data set columns are concerned. */
export interface ModelRuleUse {
  field: string;
  operator: string;
  value: string;
}

/**
 * Why a data set cannot change as asked: the scoring model (approved by a
 * second person) reads its columns by name and type, and picks text values
 * from a column's list. Renaming, retyping or removing such a column, or
 * dropping a value a rule uses, would quietly change scores; the model is
 * changed first. Empty when the change is safe.
 */
export function dataSetChangeProblems(
  before: readonly DataColumn[],
  after: readonly DataColumn[] | null,
  rules: readonly ModelRuleUse[],
): string[] {
  const problems: string[] = [];
  const used = new Map<string, ModelRuleUse[]>();
  for (const rule of rules) {
    const key = normalizeFieldName(rule.field);
    used.set(key, [...(used.get(key) ?? []), rule]);
  }
  for (const column of before) {
    if (column.isIdentifier) continue;
    const key = normalizeFieldName(column.name);
    const uses = used.get(key);
    if (!uses) continue;
    const next = after?.find((c) => normalizeFieldName(c.name) === key);
    if (!next || next.isIdentifier) {
      problems.push(
        after
          ? `"${column.name}" is scored by the model: take it out of the model before removing or renaming it.`
          : `"${column.name}" is scored by the model: take it out of the model before deleting the data set.`,
      );
      continue;
    }
    if (next.type !== column.type) {
      problems.push(
        `"${column.name}" is scored by the model: its type cannot change while the model uses it.`,
      );
      continue;
    }
    const listed = next.options?.length ? new Set(next.options.map((o) => o.toLowerCase())) : null;
    if (!listed) continue;
    const missing = [
      ...new Set(
        uses
          .filter((r) => ['==', '!=', 'in'].includes(r.operator))
          .flatMap((r) => (r.operator === 'in' ? r.value.split(',') : [r.value]))
          .map((v) => v.trim())
          .filter((v) => v && !listed.has(v.toLowerCase())),
      ),
    ];
    if (missing.length) {
      problems.push(
        `"${column.name}" is scored by the model with ${listOf(missing)}, which ${missing.length === 1 ? 'is' : 'are'} not in its list of values.`,
      );
    }
  }
  return problems;
}
