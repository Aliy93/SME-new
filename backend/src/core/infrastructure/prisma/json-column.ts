/**
 * JSON kept in a text column.
 *
 * SQL Server has no JSON column type (Prisma maps none), so structured values
 * (audit metadata, approval payloads, reference-data attributes, settings) are
 * stored as JSON text in NVARCHAR(MAX). Repositories write with `toJsonColumn`
 * and read with `fromJsonColumn`; nothing above the repository sees the text.
 */
export function toJsonColumn(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/** `null`/`undefined` stay NULL in the database (for nullable columns). */
export function toNullableJsonColumn(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

/** The stored value, or `fallback` when the column is NULL, empty or not valid JSON. */
export function fromJsonColumn<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined || text === '') return fallback;
  try {
    const value = JSON.parse(text) as T | null;
    return value ?? fallback;
  } catch {
    return fallback;
  }
}
