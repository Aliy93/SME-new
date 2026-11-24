/**
 * Restores view data sent by the backend (modules/lending/presentation/views/view-codec.ts):
 * tagged Dates become Dates again, tagged Decimals become `ViewDecimal`s (the
 * exact decimal string, usable everywhere the pages used a Prisma Decimal:
 * `toCents(d)`, `String(d)`, `Number(d)`, `d.toFixed(2)`).
 */
export class ViewDecimal {
  constructor(private readonly value: string) {}
  toString(): string {
    return this.value;
  }
  toJSON(): string {
    return this.value;
  }
  valueOf(): number {
    return Number(this.value);
  }
  toNumber(): number {
    return Number(this.value);
  }
  toFixed(digits?: number): string {
    return digits === undefined ? this.value : Number(this.value).toFixed(digits);
  }
}

function isTagged(value: Record<string, unknown>, tag: string): boolean {
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === tag;
}

export function decodeView(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(decodeView);
  const record = value as Record<string, unknown>;
  if (isTagged(record, '$date'))
    return record.$date === null ? new Date(NaN) : new Date(String(record.$date));
  if (isTagged(record, '$decimal')) return new ViewDecimal(String(record.$decimal));
  if (isTagged(record, '$bigint')) return BigInt(String(record.$bigint));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) out[k] = decodeView(v);
  return out;
}
