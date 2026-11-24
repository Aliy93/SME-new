/**
 * The wire form of view data. Views return what the server components used to
 * hold in memory: Dates and Prisma Decimals among plain values. JSON would turn
 * a Date into a string and a Decimal into a number (losing exactness), so they
 * travel tagged and the frontend restores them (features/lending/api/view-codec.ts).
 *
 *   Date     → { "$date": "2026-11-10T08:00:00.000Z" }
 *   Decimal  → { "$decimal": "1250.50" }
 *   bigint   → { "$bigint": "42" }
 */

function isDecimal(value: object): value is { toFixed(): string } {
  const v = value as Record<string, unknown>;
  return (
    typeof v['toFixed'] === 'function' &&
    typeof v['isZero'] === 'function' &&
    'd' in v &&
    'e' in v &&
    's' in v
  );
}

export function encodeView(value: unknown, depth = 0): unknown {
  if (depth > 40) throw new Error('View data is nested too deeply to send.');
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new Error('A view returned a function; only data can be sent to the page.');
  }
  if (typeof value !== 'object') return value;
  if (value instanceof Date)
    return { $date: Number.isNaN(value.getTime()) ? null : value.toISOString() };
  if (isDecimal(value)) return { $decimal: value.toFixed() };
  if (Array.isArray(value)) return value.map((v) => encodeView(v, depth + 1));
  if (value instanceof Map) return encodeView(Object.fromEntries(value), depth + 1);
  if (value instanceof Set) return encodeView([...value], depth + 1);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) out[k] = encodeView(v, depth + 1);
  }
  return out;
}
