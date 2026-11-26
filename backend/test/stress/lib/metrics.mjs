/**
 * Every request the stress test makes, by phase and operation: latency
 * percentiles, answers by status, and a few sample messages per refusal.
 *
 * "Errors" are what a user must never see: no answer (time-out, connection
 * reset) or a 5xx. A 4xx is the system refusing something on purpose (no
 * funds, a payment already open, a rate limit) and is reported as a refusal.
 */

const percentile = (sorted, p) =>
  sorted.length === 0
    ? 0
    : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

export const isError = (status) => status === 0 || status >= 500;

function summarize(durations, statuses) {
  const sorted = Float64Array.from(durations).sort();
  let errors = 0;
  let refusals = 0;
  for (const [status, n] of statuses) {
    if (isError(status)) errors += n;
    else if (status >= 400) refusals += n;
  }
  return {
    count: sorted.length,
    errors,
    refusals,
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.length ? sorted[sorted.length - 1] : 0,
    statuses: Object.fromEntries([...statuses].sort((a, b) => a[0] - b[0])),
  };
}

export class Metrics {
  constructor() {
    /** phase → { startedAt, endedAt, ops: label → { durations, statuses, samples } } */
    this.phases = new Map();
    this.current = null;
    this.begin('setup');
  }

  begin(name) {
    if (this.current) this.current.endedAt ??= performance.now();
    this.current = { name, startedAt: performance.now(), endedAt: null, ops: new Map() };
    this.phases.set(name, this.current);
    return this.current;
  }

  end() {
    if (this.current) this.current.endedAt ??= performance.now();
  }

  record(label, status, ms, sample) {
    const phase = this.current;
    let op = phase.ops.get(label);
    if (!op) {
      op = { durations: [], statuses: new Map(), samples: new Map() };
      phase.ops.set(label, op);
    }
    op.durations.push(ms);
    op.statuses.set(status, (op.statuses.get(status) ?? 0) + 1);
    if (sample && (status >= 400 || status === 0)) {
      const key = `${status} ${sample}`;
      op.samples.set(key, (op.samples.get(key) ?? 0) + 1);
    }
  }

  /** Answers that took longer than `limitMs`, per operation, over every phase. */
  slowerThan(limitMs) {
    const counts = new Map();
    for (const phase of this.phases.values()) {
      for (const [label, op] of phase.ops) {
        let n = 0;
        for (const d of op.durations) if (d > limitMs) n += 1;
        if (n) counts.set(label, (counts.get(label) ?? 0) + n);
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1]);
  }

  /** One phase, or all phases merged when `names` lists several. */
  summary(names = [...this.phases.keys()]) {
    const ops = new Map();
    let seconds = 0;
    for (const name of names) {
      const phase = this.phases.get(name);
      if (!phase) continue;
      seconds += ((phase.endedAt ?? performance.now()) - phase.startedAt) / 1000;
      for (const [label, op] of phase.ops) {
        let merged = ops.get(label);
        if (!merged) {
          merged = { durations: [], statuses: new Map(), samples: new Map() };
          ops.set(label, merged);
        }
        for (const d of op.durations) merged.durations.push(d);
        for (const [s, n] of op.statuses) merged.statuses.set(s, (merged.statuses.get(s) ?? 0) + n);
        for (const [k, n] of op.samples) merged.samples.set(k, (merged.samples.get(k) ?? 0) + n);
      }
    }
    const all = { durations: [], statuses: new Map() };
    const byOp = [];
    for (const [label, op] of ops) {
      for (const d of op.durations) all.durations.push(d);
      for (const [s, n] of op.statuses) all.statuses.set(s, (all.statuses.get(s) ?? 0) + n);
      byOp.push({
        label,
        ...summarize(op.durations, op.statuses),
        rps: seconds > 0 ? op.durations.length / seconds : 0,
        samples: [...op.samples].sort((a, b) => b[1] - a[1]).slice(0, 4),
      });
    }
    byOp.sort((a, b) => b.p95 - a.p95);
    const total = summarize(all.durations, all.statuses);
    return { seconds, ...total, rps: seconds > 0 ? total.count / seconds : 0, byOp };
  }
}

// ── Console tables ─────────────────────────────────────────────────────────

/** Milliseconds for a table column (seconds, marked, from ten seconds up). */
export const ms = (value) =>
  value >= 10_000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}`;
/** A duration in a sentence, with its unit. */
export const duration = (value) =>
  value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
export const int = (value) => Math.round(value).toLocaleString('en-US');
export const money = (cents) =>
  (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function table(columns, rows) {
  const cells = rows.map((row) => columns.map((c) => String(c.value(row))));
  const widths = columns.map((c, i) => Math.max(c.header.length, ...cells.map((r) => r[i].length)));
  const line = (values) =>
    values
      .map((v, i) => (columns[i].align === 'left' ? v.padEnd(widths[i]) : v.padStart(widths[i])))
      .join('  ');
  return [
    line(columns.map((c) => c.header)),
    line(widths.map((w) => '─'.repeat(w))),
    ...cells.map(line),
  ].join('\n');
}

export const statusText = (statuses) =>
  Object.entries(statuses)
    .map(([s, n]) => `${s === '0' ? 'no answer' : s}×${n}`)
    .join(' ');

export function opTable(byOp) {
  return table(
    [
      { header: 'operation', value: (r) => r.label, align: 'left' },
      { header: 'requests', value: (r) => int(r.count) },
      { header: 'per s', value: (r) => r.rps.toFixed(1) },
      { header: 'p50', value: (r) => ms(r.p50) },
      { header: 'p95', value: (r) => ms(r.p95) },
      { header: 'p99', value: (r) => ms(r.p99) },
      { header: 'max', value: (r) => ms(r.max) },
      { header: 'answers', value: (r) => statusText(r.statuses), align: 'left' },
    ],
    byOp,
  );
}
