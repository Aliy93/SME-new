/**
 * The period a report covers, as the screen keeps it in the URL (`period`,
 * plus `month` or `from`/`to`) and as the reports take it (two days).
 *
 * Periods run to the business date the backend gives, not to the end of the
 * week or month, so a report never shows days that have not happened yet; and
 * not to the browser's date, so every screen agrees on what "today" is.
 * "All time" starts at the first disbursement and is held to the ten years a
 * report accepts.
 */

export const PERIODS = [
  'today',
  'week',
  'month',
  'lastMonth',
  'pickMonth',
  'quarter',
  'half',
  'year',
  'last30',
  'all',
  'custom',
] as const;
export type PeriodKey = (typeof PERIODS)[number];

/** What the screen opens on: everything lent so far, as the pilot's reports did. */
export const DEFAULT_PERIOD: PeriodKey = 'all';

/** The longest range a report accepts (the backend's limit). */
export const MAX_RANGE_DAYS = 3660;

export interface PeriodState {
  period: PeriodKey;
  /** YYYY-MM of a picked month. */
  month: string;
  /** YYYY-MM-DD of a custom range. */
  from: string;
  to: string;
}

export interface DayRange {
  from: string;
  to: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const MS_PER_DAY = 86_400_000;

/** YYYY-MM-DD ↔ days since 1970-01-01, in UTC: calendar arithmetic without time zones. */
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / MS_PER_DAY;
const isoOf = (day: number) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
const firstOfMonth = (year: number, month: number) => isoOf(Date.UTC(year, month, 1) / MS_PER_DAY);

function isDay(value: string): boolean {
  return DAY.test(value) && isoOf(dayOf(value)) === value;
}

/** The period the URL describes; anything missing or unreadable falls back to the default. */
export function readPeriod(get: (key: string) => string, today: string): PeriodState {
  const from = get('from');
  const to = get('to');
  const month = get('month');
  const asked = get('period');
  let period: PeriodKey = (PERIODS as readonly string[]).includes(asked)
    ? (asked as PeriodKey)
    : DEFAULT_PERIOD;
  // A link from before the presets: a bare range is a custom one.
  if (!asked && (isDay(from) || isDay(to))) period = 'custom';
  const state: PeriodState = {
    period,
    month: MONTH.test(month) ? month : today.slice(0, 7),
    from: isDay(from) ? from : '',
    to: isDay(to) ? to : '',
  };
  if (state.period === 'custom' && !state.from && !state.to) state.period = DEFAULT_PERIOD;
  return state;
}

/** The days a period covers, ending no later than today. */
export function periodRange(state: PeriodState, today: string, firstDay: string | null): DayRange {
  const t = dayOf(today);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const clamp = (range: DayRange): DayRange => {
    const to = range.to > today ? today : range.to;
    const floor = isoOf(dayOf(to) - MAX_RANGE_DAYS);
    const from = range.from < floor ? floor : range.from;
    return { from: from > to ? to : from, to };
  };
  switch (state.period) {
    case 'today':
      return { from: today, to: today };
    case 'week':
      // Weeks start on Monday.
      return { from: isoOf(t - ((new Date(t * MS_PER_DAY).getUTCDay() + 6) % 7)), to: today };
    case 'month':
      return { from: firstOfMonth(year, month), to: today };
    case 'lastMonth':
      return {
        from: firstOfMonth(year, month - 1),
        to: isoOf(dayOf(firstOfMonth(year, month)) - 1),
      };
    case 'pickMonth': {
      const [y, m] = [Number(state.month.slice(0, 4)), Number(state.month.slice(5, 7)) - 1];
      return clamp({ from: firstOfMonth(y, m), to: isoOf(dayOf(firstOfMonth(y, m + 1)) - 1) });
    }
    case 'quarter':
      return { from: firstOfMonth(year, Math.floor(month / 3) * 3), to: today };
    case 'half':
      return { from: firstOfMonth(year, month < 6 ? 0 : 6), to: today };
    case 'year':
      return { from: firstOfMonth(year, 0), to: today };
    case 'last30':
      return { from: isoOf(t - 30), to: today };
    case 'all':
      return clamp({ from: firstDay && firstDay < today ? firstDay : today, to: today });
    case 'custom': {
      const from = state.from || state.to;
      const to = state.to || state.from;
      return clamp(from <= to ? { from, to } : { from: to, to: from });
    }
  }
}

/** The URL keys of a period; the others are cleared. */
export function periodQuery(
  state: Pick<PeriodState, 'period'> & Partial<PeriodState>,
): Record<string, string | null> {
  return {
    period: state.period === DEFAULT_PERIOD ? null : state.period,
    month: state.period === 'pickMonth' ? (state.month ?? null) : null,
    from: state.period === 'custom' ? (state.from ?? null) : null,
    to: state.period === 'custom' ? (state.to ?? null) : null,
  };
}

/** The months a month can be picked from: this one back to the first loan's (at most five years), latest first. */
export function pickableMonths(today: string, firstDay: string | null): string[] {
  const end = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1;
  const first = firstDay
    ? Number(firstDay.slice(0, 4)) * 12 + Number(firstDay.slice(5, 7)) - 1
    : end;
  const start = Math.max(Math.min(first, end), end - 59);
  const months: string[] = [];
  for (let m = end; m >= start; m -= 1)
    months.push(`${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`);
  return months;
}
