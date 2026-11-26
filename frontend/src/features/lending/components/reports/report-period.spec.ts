import { describe, expect, it } from 'vitest';
import {
  periodQuery,
  periodRange,
  pickableMonths,
  readPeriod,
  type PeriodState,
} from './report-period';

const TODAY = '2026-11-26'; // a Thursday
const url = (params: Record<string, string>) => (key: string) => params[key] ?? '';
const range = (
  state: Partial<PeriodState> & Pick<PeriodState, 'period'>,
  firstDay: string | null = '2026-03-14',
) => periodRange({ month: '', from: '', to: '', ...state }, TODAY, firstDay);

describe('report periods', () => {
  it.each([
    ['today', '2026-11-26', '2026-11-26'],
    ['week', '2026-11-23', '2026-11-26'],
    ['month', '2026-11-01', '2026-11-26'],
    ['lastMonth', '2026-10-01', '2026-10-31'],
    ['quarter', '2026-10-01', '2026-11-26'],
    ['half', '2026-07-01', '2026-11-26'],
    ['year', '2026-01-01', '2026-11-26'],
    ['last30', '2026-10-27', '2026-11-26'],
    ['all', '2026-03-14', '2026-11-26'],
  ] as const)('%s runs from %s to %s, never past today', (period, from, to) => {
    expect(range({ period })).toEqual({ from, to });
  });

  it('picks a whole month, and this month only up to today', () => {
    expect(range({ period: 'pickMonth', month: '2026-02' })).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(range({ period: 'pickMonth', month: '2026-11' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-26',
    });
    expect(range({ period: 'pickMonth', month: '2025-12' })).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
  });

  it('turns the year in January and starts the week on Monday', () => {
    expect(
      periodRange({ period: 'lastMonth', month: '', from: '', to: '' }, '2027-01-15', null),
    ).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(
      periodRange({ period: 'week', month: '', from: '', to: '' }, '2026-11-23', null).from,
    ).toBe('2026-11-23');
    expect(
      periodRange({ period: 'week', month: '', from: '', to: '' }, '2026-11-29', null).from,
    ).toBe('2026-11-23');
  });

  it('starts all time today before the first loan, and holds it to ten years', () => {
    expect(range({ period: 'all' }, null)).toEqual({ from: TODAY, to: TODAY });
    // 3,660 days, the backend's limit.
    expect(range({ period: 'all' }, '2001-01-01').from).toBe('2016-11-18');
  });

  it('takes a custom range in either order, one day when only one end is given', () => {
    expect(range({ period: 'custom', from: '2026-11-20', to: '2026-11-01' })).toEqual({
      from: '2026-11-01',
      to: '2026-11-20',
    });
    expect(range({ period: 'custom', from: '2026-11-20' })).toEqual({
      from: '2026-11-20',
      to: '2026-11-20',
    });
    expect(range({ period: 'custom', from: '2026-11-20', to: '2027-02-01' }).to).toBe(TODAY);
  });

  it('reads the URL, keeping old links with a bare range', () => {
    expect(readPeriod(url({}), TODAY)).toMatchObject({ period: 'all', month: '2026-11' });
    expect(readPeriod(url({ period: 'pickMonth', month: '2026-07' }), TODAY)).toMatchObject({
      period: 'pickMonth',
      month: '2026-07',
    });
    expect(readPeriod(url({ from: '2026-10-01', to: '2026-10-31' }), TODAY)).toMatchObject({
      period: 'custom',
      from: '2026-10-01',
    });
    expect(readPeriod(url({ period: 'custom' }), TODAY).period).toBe('all');
    expect(
      readPeriod(url({ period: 'nonsense', month: '2026-13', from: '2026-02-30' }), TODAY),
    ).toEqual({
      period: 'all',
      month: '2026-11',
      from: '',
      to: '',
    });
  });

  it('writes only the keys a period needs', () => {
    expect(periodQuery({ period: 'all' })).toEqual({
      period: null,
      month: null,
      from: null,
      to: null,
    });
    expect(periodQuery({ period: 'pickMonth', month: '2026-07' })).toEqual({
      period: 'pickMonth',
      month: '2026-07',
      from: null,
      to: null,
    });
    expect(periodQuery({ period: 'custom', from: '2026-11-01', to: '2026-11-03' })).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-03',
    });
  });

  it('offers the months since the first loan, latest first, at most five years', () => {
    expect(pickableMonths(TODAY, '2026-09-10')).toEqual(['2026-11', '2026-10', '2026-09']);
    expect(pickableMonths(TODAY, null)).toEqual(['2026-11']);
    expect(pickableMonths(TODAY, '2001-01-01')).toHaveLength(60);
  });
});
