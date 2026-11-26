import { isoToDay } from '#modules/lending/domain/business-date.js';
import { positionKey, principalPositions, type PrincipalMovement } from './principal-series.js';

const D = isoToDay;
const m = (providerId: string, loanId: string | null, day: string, amount: number): PrincipalMovement => ({
  providerId,
  loanId,
  day: D(day),
  amount,
});

describe('principal outstanding at the end of a day', () => {
  // l1 is paid out, part repaid, then settled; l2 is paid out later and returned by the bank.
  const movements = [
    m('p1', 'l1', '2026-11-01', 1_000),
    m('p1', 'l1', '2026-11-05', -400),
    m('p1', 'l2', '2026-11-03', 2_000),
    m('p1', 'l1', '2026-11-08', -600),
    m('p1', 'l2', '2026-11-09', -2_000),
    m('p2', 'l9', '2026-11-02', 700),
  ];
  const at = (providerId: string, day: string) =>
    principalPositions(movements, [{ providerId, day: D(day) }]).get(positionKey(providerId, D(day)));

  it.each([
    ['2026-10-31', 0, 0],
    ['2026-11-01', 1_000, 1],
    ['2026-11-04', 3_000, 2],
    ['2026-11-05', 2_600, 2],
    ['2026-11-08', 2_000, 1],
    ['2026-11-09', 0, 0],
  ])('on %s: %i owed on %i loans', (day, principal, loans) => {
    expect(at('p1', day)).toEqual({ principal, loans });
  });

  it('keeps providers apart and answers many days at once, in any order', () => {
    const asked = [
      { providerId: 'p1', day: D('2026-11-05') },
      { providerId: 'p2', day: D('2026-11-01') },
      { providerId: 'p2', day: D('2026-11-30') },
      { providerId: 'p1', day: D('2026-11-02') },
    ];
    const positions = principalPositions([...movements].reverse(), asked);
    expect(positions.get(positionKey('p1', D('2026-11-05')))).toEqual({ principal: 2_600, loans: 2 });
    expect(positions.get(positionKey('p1', D('2026-11-02')))).toEqual({ principal: 1_000, loans: 1 });
    expect(positions.get(positionKey('p2', D('2026-11-01')))).toEqual({ principal: 0, loans: 0 });
    expect(positions.get(positionKey('p2', D('2026-11-30')))).toEqual({ principal: 700, loans: 1 });
  });

  it('counts a line without a loan in the principal, never as a loan', () => {
    const positions = principalPositions([m('p1', null, '2026-11-01', 5_000), m('p1', 'l1', '2026-11-01', 1_000)], [
      { providerId: 'p1', day: D('2026-11-01') },
    ]);
    expect(positions.get(positionKey('p1', D('2026-11-01')))).toEqual({ principal: 6_000, loans: 1 });
  });
});
