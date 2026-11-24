/**
 * The business calendar.
 *
 * A loan's life is counted in whole days: a day of interest, a due date, a day
 * past due. The previous system used `startOfDay(new Date())`, which is
 * midnight in whatever timezone the server process happens to run in — so the
 * same repayment could land on a different day, and accrue a different amount,
 * depending on the host. Here a business day is an integer (days since
 * 1970-01-01) in one declared timezone, and a date column is written and read
 * as UTC midnight of that day, which SQL Server's `date` type stores exactly.
 */

export type Day = number;

const MS_PER_DAY = 86_400_000;

export interface BusinessCalendarConfig {
  /** Minutes east of UTC (Ethiopia: 180, no daylight saving). */
  offsetMinutes: number;
  /** Pins "today" (YYYY-MM-DD) so QA can walk a loan into arrears. Never set in production. */
  dateOverride: string | null;
}

let calendar: BusinessCalendarConfig = { offsetMinutes: 180, dateOverride: null };

/** Set once at startup from the lending configuration (and by tests). */
export function configureBusinessCalendar(config: BusinessCalendarConfig): void {
  if (!Number.isFinite(config.offsetMinutes) || Math.abs(config.offsetMinutes) > 14 * 60) {
    throw new Error('The business UTC offset must be within ±14 hours.');
  }
  if (config.dateOverride !== null) isoToDay(config.dateOverride);
  calendar = { ...config };
}

export function businessCalendar(): Readonly<BusinessCalendarConfig> {
  return calendar;
}

export function businessOffsetMinutes(): number {
  return calendar.offsetMinutes;
}

/** Today in the business calendar (the pinned date when one is configured). */
export function today(now: Date = new Date()): Day {
  return calendar.dateOverride ? isoToDay(calendar.dateOverride) : dayFromInstant(now);
}

/** The business day a moment falls on. Unlike `today`, it is never overridden. */
export function dayFromInstant(at: Date): Day {
  return Math.floor((at.getTime() + businessOffsetMinutes() * 60_000) / MS_PER_DAY);
}

/** The moment a business day begins, for filtering a timestamp column by day. */
export function dayStart(day: Day): Date {
  return new Date(day * MS_PER_DAY - businessOffsetMinutes() * 60_000);
}

/** The hour on the business clock (0–23), for work that should wait until morning. */
export function businessHour(now: Date = new Date()): number {
  const minutes = Math.floor((now.getTime() + businessOffsetMinutes() * 60_000) / 60_000);
  return Math.floor((((minutes % 1440) + 1440) % 1440) / 60);
}

/** A `@db.Date` value (UTC midnight) → business day. */
export function dayFromDate(date: Date): Day {
  return Math.floor(date.getTime() / MS_PER_DAY);
}

/** Business day → the Date Prisma should write to a `@db.Date` column. */
export function dateFromDay(day: Day): Date {
  return new Date(day * MS_PER_DAY);
}

export function addDays(day: Day, days: number): Day {
  return day + days;
}

export function dayToIso(day: Day): string {
  return dateFromDay(day).toISOString().slice(0, 10);
}

export function isoToDay(iso: string): Day {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) throw new Error(`Not a YYYY-MM-DD date: "${iso}"`);
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const day = ms / MS_PER_DAY;
  if (dayToIso(day) !== iso.trim()) throw new Error(`Not a real calendar date: "${iso}"`);
  return day;
}

/** Parses an optional query-string date, or returns the fallback. */
export function parseIsoDay(value: string | null | undefined, fallback: Day): Day {
  if (!value) return fallback;
  try {
    return isoToDay(value);
  } catch {
    return fallback;
  }
}

/**
 * A day in the Ethiopian calendar, for Amharic messages ("21 ኅዳር 2019 ዓ.ም.").
 * Built from Intl parts so the era reads in Amharic whatever the ICU data says.
 */
export function formatDayEthiopic(day: Day | null | undefined): string {
  if (day === null || day === undefined) return '—';
  const parts = new Intl.DateTimeFormat('am-ET-u-ca-ethiopic', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(dateFromDay(day));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('day')} ${part('month')} ${part('year')} ዓ.ም.`;
}

export function formatDay(day: Day | null | undefined): string {
  if (day === null || day === undefined) return '—';
  return dateFromDay(day).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
