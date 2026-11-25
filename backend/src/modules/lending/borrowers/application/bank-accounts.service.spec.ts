import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import { decideEligibility, buildFeatures } from '#modules/lending/origination/domain/eligibility.js';
import { BorrowerBanking } from './bank-accounts.service.js';
import type { CoreBankingProfileRecord } from './ports/borrower.repository.js';

const DAY = 86_400_000;

/** The bank: each read waits until the test answers it. */
function setup(options: { accounts?: string[]; profile?: Partial<CoreBankingProfileRecord> } = {}) {
  const pending: Array<{ account: string; answer: () => void; fail: () => void }> = [];
  let profile: CoreBankingProfileRecord | null = options.profile
    ? { values: '{}', accountCount: 1, fetchedAt: null, attemptedAt: new Date(0), lastError: null, startedAt: null, ...options.profile }
    : null;
  const repository = {
    noteBankBranch: vi.fn((_id: string, _branch: string | null) => Promise.resolve(false)),
    accounts: () => Promise.resolve((options.accounts ?? ['1000000000001']).map((accountNumber) => ({ accountNumber }))),
    coreBankingProfile: () => Promise.resolve(profile),
    claimProfileFetch: vi.fn((_id: string, now: Date, abandonedBefore: Date) => {
      if (profile?.startedAt && profile.startedAt >= abandonedBefore) return Promise.resolve(false);
      profile = { ...(profile ?? { values: '{}', accountCount: 0, fetchedAt: null, attemptedAt: now, lastError: null }), startedAt: now };
      return Promise.resolve(true);
    }),
    releaseProfileFetch: vi.fn(() => {
      if (profile) profile = { ...profile, startedAt: null };
      return Promise.resolve();
    }),
    saveCoreBankingProfile: vi.fn((_id: string, values: Partial<CoreBankingProfileRecord>) => {
      profile = { ...profile!, ...values };
      return Promise.resolve();
    }),
  };
  const bank = {
    customerInfo: () =>
      Promise.resolve({ netMonthlyIncome: 12_000, dateOfBirth: '1990-01-01', accountOpeningDate: '2020-01-01', occupation: null, region: null, city: null, branchCode: 'ADD01' }),
    statement: (account: string) =>
      new Promise((resolve, reject) =>
        pending.push({ account, answer: () => resolve([]), fail: () => reject(new Error('timeout')) }),
      ),
  };
  const banking = new BorrowerBanking(
    repository as never,
    bank as never,
    { findById: () => Promise.resolve(null), visibleTo: () => Promise.resolve([{ requiresScoring: true, providerId: 'p1' }]) } as never,
    { get: () => Promise.resolve([{ rules: [{ field: 'netMonthlyIncome' }] }]) } as never,
    {} as never,
    { lending: { coreBanking: { statementWorkers: 3 } } } as unknown as AppConfig,
    { bankDataRefreshHours: () => Promise.resolve(24), bankDataMaxAgeDays: () => Promise.resolve(31) } as never,
    { record: () => Promise.resolve() } as never,
  );
  return { banking, repository, pending, profile: () => profile };
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
const model = [
  { name: 'Income', weight: 1, rules: [{ field: 'netMonthlyIncome', operator: '>=' as const, value: '1', score: 10 }] },
];
const decision = async (banking: BorrowerBanking) =>
  decideEligibility({
    product: {
      id: 'p',
      name: 'Loan',
      providerId: 'p1',
      available: true,
      minAmount: 100,
      maxAmount: 10_000,
      allowConcurrentLoans: true,
      requiresScoring: true,
      eligibilityListId: null,
      eligibilityFilter: null,
      cycleUnreadable: false,
      cycle: null,
      tiers: [{ minScore: 1, maxScore: 100, maxAmount: '100' }],
    },
    settings: { applicationsEnabled: true, refuseAfterWriteOff: true, maxOpenLoans: 3 },
    borrower: { status: 'ACTIVE', isNpl: false },
    writtenOffLoans: 0,
    onList: null,
    openLoans: [],
    pendingApplications: [],
    features: buildFeatures([], await banking.profileValues('b1'), []),
    scoringModel: model,
    bankChecking: await banking.profileChecking('b1'),
  }).reasonCode;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  for (const level of ['warn', 'error'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('bank records with a slow bank', () => {
  it('show "still checking", then the decision, without the borrower trying again', async () => {
    const { banking, pending } = setup();
    expect(await decision(banking)).toBe('BANK_UNAVAILABLE');
    await banking.requestProfile('b1');
    await settle();
    expect(pending).toHaveLength(1);
    expect(await decision(banking)).toBe('BANK_CHECKING');
    // asked again while it runs: the bank still has one request
    await banking.requestProfile('b1');
    await settle();
    expect(pending).toHaveLength(1);
    pending[0]!.answer();
    await settle();
    expect(await banking.profileChecking('b1')).toBe(false);
    expect(await decision(banking)).toBe('ELIGIBLE');
  });

  it('say the bank is unavailable when it does not answer, and ask again after ten minutes', async () => {
    const { banking, pending, profile } = setup();
    await banking.requestProfile('b1');
    await settle();
    pending[0]!.fail();
    await settle();
    expect(profile()!.lastError).toMatch(/could not be read/);
    expect(await decision(banking)).toBe('BANK_UNAVAILABLE');
    await banking.requestProfile('b1');
    await settle();
    expect(pending).toHaveLength(1);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await banking.requestProfile('b1');
    await settle();
    expect(pending).toHaveLength(2);
  });

  it('do not hold a screen longer than it asked to wait', async () => {
    const { banking } = setup();
    const waited = banking.requestProfile('b1', 2_500);
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(waited).resolves.toBeUndefined();
  });

  it('keep deciding on the last good figures until they are too old', async () => {
    const good = { values: '{"netMonthlyIncome":5000}', fetchedAt: new Date(Date.now() - 2 * DAY), attemptedAt: new Date(Date.now() - 2 * DAY) };
    const { banking, pending } = setup({ profile: good });
    await banking.requestProfile('b1');
    await settle();
    expect(await decision(banking)).toBe('ELIGIBLE');
    pending[0]!.fail();
    await settle();
    expect(await decision(banking)).toBe('ELIGIBLE');
    vi.setSystemTime(Date.now() + 30 * DAY);
    expect(await decision(banking)).toBe('BANK_UNAVAILABLE');
  });

  it('are asked of the bank once, however many instances want them', async () => {
    const { banking, repository, pending } = setup({ profile: { startedAt: new Date() } });
    await banking.requestProfile('b1');
    await settle();
    expect(repository.claimProfileFetch).toHaveBeenCalledOnce();
    expect(pending).toHaveLength(0);
    // the other instance is at it
    expect(await decision(banking)).toBe('BANK_CHECKING');
  });

  it('are free to be read again when the process stops half-way', async () => {
    const { banking, profile } = setup();
    await banking.requestProfile('b1');
    await settle();
    expect(profile()!.startedAt).not.toBeNull();
    await banking.onApplicationShutdown();
    expect(profile()!.startedAt).toBeNull();
  });

  it('start to be read at sign-in', async () => {
    const { banking, pending } = setup();
    await banking.prefetch({ id: 'b1', phoneNumber: '251911223344', branchCode: 'ADD01' });
    await settle();
    expect(pending).toHaveLength(1);
  });

  it('say which branch a borrower belongs to, asked once at sign-in when nobody has', async () => {
    const { banking, repository } = setup();
    await banking.prefetch({ id: 'b1', phoneNumber: '251911223344', branchCode: null });
    await settle();
    expect(repository.noteBankBranch).toHaveBeenCalledWith('b1', 'ADD01', expect.any(Date));

    repository.noteBankBranch.mockClear();
    await banking.prefetch({ id: 'b2', phoneNumber: '251911223345', branchCode: 'ADD01' });
    await settle();
    expect(repository.noteBankBranch).not.toHaveBeenCalled();
  });
});
