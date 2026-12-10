import { describe, expect, it } from 'vitest';
import { branchCodeOf, branchesOfUnits, listedBranch, parseUnits, unitKey } from './branches.js';

describe('branch codes', () => {
  it.each([
    ['add01', 'ADD01'],
    [' ET0010222 ', 'ET0010222'],
    [222, '222'],
    ['0222', '222'],
    ['0', '0'],
    ['000', '0'],
  ])('%s is %s', (given, code) => {
    expect(branchCodeOf(given)).toBe(code);
  });

  it.each([null, undefined, '', '   ', 'A,B', 'A:B', "A'B", {}, 'x'.repeat(65)])('%s is not one', (given) => {
    expect(branchCodeOf(given)).toBeNull();
  });
});

describe('a branch core banking names by its number', () => {
  const list = ['ET0010001', 'ET0010032', 'ET0010132', 'ET0010324', 'ET0010409', 'ET0011132'];

  it.each([
    ['132', 'ET0010132'],
    ['1', 'ET0010001'],
    ['32', 'ET0010032'],
    ['324', 'ET0010324'],
    ['409', 'ET0010409'],
    ['1132', 'ET0011132'],
  ])('%s is %s on the list', (given, listed) => {
    expect(listedBranch(given, list)).toBe(listed);
  });

  it.each(['ET0010132', 'ET0010999', '999', '10132', 'HQ'])('%s stays as it is', (given) => {
    expect(listedBranch(given, list)).toBe(given);
  });

  it('stays when the list has that very code, fits it twice, or is empty', () => {
    expect(listedBranch('132', ['132', 'ET0010132'])).toBe('132');
    expect(listedBranch('132', ['ET0010132', 'ET0020132'])).toBe('132');
    expect(listedBranch('132', [])).toBe('132');
  });

  it('is not a longer number on a list of numbers, nor a branch whose number only ends alike', () => {
    expect(listedBranch('132', ['10132', '1132'])).toBe('132');
    expect(listedBranch('132', ['ET0011132'])).toBe('132');
  });
});

describe('the branches of some units', () => {
  const branches = [
    { code: 'ADD01', district: 'AA' },
    { code: 'ADD02', district: 'AA' },
    { code: 'BHD01', district: 'AM' },
    { code: 'NEW01', district: null },
  ];

  it('are the branches named, and every branch of a district named', () => {
    expect(branchesOfUnits([{ kind: 'BRANCH', code: 'BHD01' }], branches)).toEqual(['BHD01']);
    expect(branchesOfUnits([{ kind: 'DISTRICT', code: 'AA' }], branches)).toEqual(['ADD01', 'ADD02']);
    expect(
      branchesOfUnits(
        [
          { kind: 'BRANCH', code: 'ADD01' },
          { kind: 'DISTRICT', code: 'AA' },
        ],
        branches,
      ),
    ).toEqual(['ADD01', 'ADD02']);
  });

  it('are none when the district has none: confined to nothing is not unconfined', () => {
    expect(branchesOfUnits([{ kind: 'DISTRICT', code: 'XX' }], branches)).toEqual([]);
    expect(branchesOfUnits([], branches)).toEqual([]);
  });
});

describe('units in a session', () => {
  it('travel as text', () => {
    const units = [
      { kind: 'BRANCH' as const, code: 'ADD01' },
      { kind: 'DISTRICT' as const, code: 'AA' },
    ];
    expect(parseUnits(units.map(unitKey).join(','))).toEqual(units);
  });

  it('that cannot be read confine to nothing', () => {
    expect(parseUnits('')).toEqual([]);
    expect(parseUnits('ADD01,REGION:AA,BRANCH:')).toEqual([]);
  });
});
