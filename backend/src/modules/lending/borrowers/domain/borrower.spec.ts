import { describe, expect, it } from 'vitest';
import { accountInUse, holderName, homeAfterMerge, scoredAccount } from './borrower.js';

const accounts = (...names: (string | null)[]) => names.map((accountName) => ({ accountName }));

describe('holderName', () => {
  it('takes the name on the accounts, in normal case when the bank keeps capitals', () => {
    expect(holderName(accounts('ABEBE KEBEDE ALEMU', 'ABEBE KEBEDE ALEMU'))).toBe(
      'Abebe Kebede Alemu',
    );
    expect(holderName(accounts('Sara  Tesfaye '))).toBe('Sara Tesfaye');
  });

  it('names the person, not the business, when most accounts carry the person', () => {
    expect(holderName(accounts('KEBEDE TRADING PLC', 'ABEBE KEBEDE', 'abebe kebede'))).toBe(
      'Abebe Kebede',
    );
  });

  it('keeps names outside the Latin alphabet as the bank wrote them', () => {
    expect(holderName(accounts('አበበ ከበደ'))).toBe('አበበ ከበደ');
  });

  it('gives nothing when no account carries a usable name', () => {
    expect(holderName(accounts(null, '', '12345', '<b>x</b>'))).toBeNull();
    expect(holderName([])).toBeNull();
  });
});

describe('the branch of a merged record', () => {
  const record = (branchCode: string | null, branchSource: string | null = branchCode && 'CBS') => ({
    branchCode,
    branchSource,
  });

  it('is the surviving record’s, the other’s when it has none, and the one staff set over the bank’s', () => {
    expect(homeAfterMerge(record('ADD01'), record('BHD01'))).toEqual(record('ADD01'));
    expect(homeAfterMerge(record(null), record('BHD01'))).toEqual(record('BHD01'));
    expect(homeAfterMerge(record('ADD01'), record('BHD01', 'STAFF'))).toEqual(record('BHD01', 'STAFF'));
    expect(homeAfterMerge(record('ADD01', 'STAFF'), record('BHD01', 'STAFF'))).toEqual(record('ADD01', 'STAFF'));
    expect(homeAfterMerge(record(null), record(null))).toEqual(record(null));
  });
});

describe('the account in use', () => {
  const chosenAt = new Date('2026-11-26T10:00:00Z');
  const account = (accountNumber: string, chosen = false) => ({ accountNumber, chosenAt: chosen ? chosenAt : null });

  it('is the one the borrower chose, which scoring reads alone', () => {
    const accounts = [account('1000'), account('2000', true)];
    expect(accountInUse(accounts)?.accountNumber).toBe('2000');
    expect(scoredAccount(accounts)).toBe('2000');
  });

  it('is the only account when there is one, and scoring reads every account', () => {
    expect(accountInUse([account('1000')])?.accountNumber).toBe('1000');
    expect(scoredAccount([account('1000')])).toBeNull();
  });

  it('is none while several accounts wait for a choice (the app asks)', () => {
    const accounts = [account('1000'), account('2000')];
    expect(accountInUse(accounts)).toBeNull();
    expect(scoredAccount(accounts)).toBeNull();
    expect(accountInUse([])).toBeNull();
  });
});
