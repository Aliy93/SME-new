import { ValidationError, type FieldIssue } from '#core/domain/errors/app-error.js';

/** Text of a scalar from outside (JSON, a spreadsheet cell); anything else reads as empty. */
export function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return value.toString();
  }
  return '';
}

/**
 * Collects field issues for domain validation. Paths are written the way the
 * forms address fields ("penaltyRules.1.value"), so the console can put each
 * message under the input at fault.
 */
export class Issues {
  readonly list: FieldIssue[] = [];

  add(path: ReadonlyArray<string | number> | string, message: string): void {
    const field = typeof path === 'string' ? path : path.join('.');
    this.list.push({ field, message });
  }

  /** Adds the issues of a nested check under `prefix`. */
  addAll(prefix: ReadonlyArray<string | number>, issues: readonly FieldIssue[]): void {
    for (const issue of issues) {
      this.list.push({ ...issue, field: [...prefix, issue.field].filter((p) => p !== '').join('.') });
    }
  }

  get empty(): boolean {
    return this.list.length === 0;
  }

  /** Throws a ValidationError carrying every issue, when there is one. */
  throwIfAny(): void {
    if (this.list.length) throw new ValidationError(this.list);
  }
}

export const isWholeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);

/** A whole number within [min, max]. */
export function checkInt(
  issues: Issues,
  path: ReadonlyArray<string | number> | string,
  value: unknown,
  min: number,
  max: number,
  message?: string,
): void {
  if (!isWholeNumber(value) || value < min || value > max) {
    issues.add(path, message ?? `Use a whole number from ${min} to ${max}.`);
  }
}

/** Non-negative decimal text with at most `decimals` places ("12", "0.5"). */
export function isDecimalText(value: unknown, decimals = 6): value is string {
  return (
    typeof value === 'string' && new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`).test(value.trim())
  );
}

export function checkText(
  issues: Issues,
  path: ReadonlyArray<string | number> | string,
  value: unknown,
  options: { min?: number; max: number; minMessage?: string },
): void {
  const text = typeof value === 'string' ? value.trim() : '';
  if (options.min !== undefined && text.length < options.min) {
    issues.add(path, options.minMessage ?? `Use at least ${options.min} characters.`);
  } else if (text.length > options.max) {
    issues.add(path, `Use at most ${options.max} characters.`);
  }
}

export function checkOneOf<T extends string>(
  issues: Issues,
  path: ReadonlyArray<string | number> | string,
  value: unknown,
  allowed: readonly T[],
): value is T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) return true;
  issues.add(path, `Choose one of: ${allowed.join(', ')}.`);
  return false;
}

/** Parses stored JSON, or returns `fallback` when it is missing or unreadable. */
export function parseJson(raw: string | null | undefined, fallback: unknown = null): unknown {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return fallback;
  }
}
