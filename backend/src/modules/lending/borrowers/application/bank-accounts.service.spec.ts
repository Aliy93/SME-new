import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import { decideEligibility, buildFeatures } from '#modules/lending/origination/domain/eligibility.js';
import { BorrowerBanking } from './bank-accounts.service.js';
import type { CoreBankingProfileRecord } from './ports/borrower.repository.js';

const DAY = 86_400_000;

/** The bank: each read waits until the test answers it. `chosen` is the account the borrower chose. */
function setup(
  options: {
    accounts?: string[];
    chosen?: string;
    profile?: Partial<CoreBankingProfileRecord>;
    /** The branch core banking names, and the codes on the bank's list. */
    branch?: string;
    list?: string[];
  } = {},
) {
  const pending: Array<{ account: string; answer: () => void; fail: () => void }> = [];
  const asked = { info: [] as string[], statement: [] as string[] };
  let profile: CoreBankingProfileRecord | null = options.profile
    ? { values: '{}', accountCount: 1, fetchedAt: null, attemptedAt: new Date(0), lastError: null, startedAt: null, basis: null, ...options.profile }
    : null;
  let chosen = options.chosen ?? null;
  const repository = {
    noteBankBranch: vi.fn((_id: string, _branch: string | null) => Promise.resolve(false)),
    bankBranches: vi.fn(() => Promise.resolve<string[]>([])),
    renameBankBranch: vi.fn((_from: string, _to: string) => Promise.resolve(1)),
    accounts: () =>
      Promise.resolve(
        (options.accounts ?? ['1000000000001']).map((accountNumber) => ({
          accountNumber,
          chosenAt: accountNumber === chosen ? new Date(0) : null,
        })),
      ),
    chooseAccount: vi.fn((_id: string, accountNumber: string) => {
      if (!(options.accounts ?? ['1000000000001']).includes(accountNumber)) return Promise.resolve(false);
      chosen = accountNumber;
      return Promise.resolve(true);
    }),
    coreBankingProfile: () => Promise.resolve(profile),
    claimProfileFetch: vi.fn((_id: string, now: Date, abandonedBefore: Date) => {
      if (profile?.startedAt && profile.startedAt >= abandonedBefore) return Promise.resolve(false);
      profile = {
        ...(profile ?? { values: '{}', accountCount: 0, fetchedAt: null, attemptedAt: now, lastError: null, basis: null }),
        startedAt: now,
      };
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
    // Each account's record differs, so the figures show which accounts were read.
    customerInfo: (account: string) => {
      asked.info.push(account);
      return Promise.resolve({
        netMonthlyIncome: Number(account.slice(-1)) * 1_000,
        dateOfBirth: '1990-01-01',
        accountOpeningDate: `20${10 + Number(account.slice(-1))}-01-01`,
        occupation: null,
        region: null,
        city: null,
        branchCode: options.branch ?? `ADD0${account.slice(-1)}`,
      });
    },
    statement: (account: string) => {
      asked.statement.push(account);
      return new Promise((resolve, reject) =>
        pending.push({ account, answer: () => resolve([]), fail: () => reject(new Error('timeout')) }),
      );
    },
  };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const banking = new BorrowerBanking(
    repository as never,
    bank as never,
    { findById: () => Promise.resolve(null), visibleTo: () => Promise.resolve([{ requiresScoring: true, providerId: 'p1' }]) } as never,
    { get: () => Promise.resolve([{ rules: [{ field: 'netMonthlyIncome' }] }]) } as never,
    { run: (work: () => Promise<unknown>) => work(), afterCommit: (work: () => unknown) => void work() } as never,
    { lending: { coreBanking: { statementWorkers: 3 } } } as unknown as AppConfig,
    { bankDataRefreshHours: () => Promise.resolve(24), bankDataMaxAgeDays: () => Promise.resolve(31) } as never,
    audit as never,
    { acquire: vi.fn(() => Promise.resolve()) },
    {
      branches: () =>
        Promise.resolve(
          (options.list ?? []).map((code) => ({ code, name: code, district: null, active: true })),
        ),
      districts: () => Promise.resolve([]),
    },
  );
  return { banking, repository, pending, asked, audit, profile: () => profile };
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
    settings: { applicationsEnabled: true, disbursementsEnabled: true, refuseAfterWriteOff: true, maxOpenLoans: 3 },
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

describe('a branch core banking names by its number', () => {
  const list = ['ET0010001', 'ET0010132'];

  it('is kept as the list writes it, so staff of that branch see the borrower', async () => {
    const { banking, repository } = setup({ branch: '132', list });
    await banking.prefetch({ id: 'b1', phoneNumber: '251911223344', branchCode: null });
    await settle();
    expect(repository.noteBankBranch).toHaveBeenCalledWith('b1', 'ET0010132', expect.any(Date));
  });

  it('is kept as core banking has it when the list does not say', async () => {
    const { banking, repository } = setup({ branch: '777', list });
    await banking.relearnBranch('b1');
    expect(repository.noteBankBranch).toHaveBeenCalledWith('b1', '777', expect.any(Date));
  });

  it('is put right for borrowers who already have it, on the record', async () => {
    const { banking, repository, audit } = setup({ list });
    repository.bankBranches.mockResolvedValue(['132', '1', '777', 'ET0010132']);
    repository.renameBankBranch.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    expect(await banking.matchBranchesToList()).toBe(3);
    expect(repository.renameBankBranch.mock.calls).toEqual([
      ['132', 'ET0010132'],
      ['1', 'ET0010001'],
    ]);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BORROWER_BRANCH_CHANGED',
        details: { from: '132', branchCode: 'ET0010132', borrowers: 3, source: 'CBS' },
      }),
    );
  });
});

describe('the account the borrower chose', () => {
  const borrower = { id: 'b1', phoneNumber: '251911223344', branchCode: 'ADD01' };
  const both = ['1000000000001', '2000000000002'];

  it('is the only account whose statement is read, while every account still names the branch', async () => {
    const { banking, pending, asked, repository, profile } = setup({ accounts: both, chosen: '2000000000002' });
    await banking.requestProfile('b1');
    await settle();
    expect(asked.statement).toEqual(['2000000000002']);
    expect([...asked.info].sort()).toEqual(both);
    pending[0]!.answer();
    await settle();
    expect(profile()).toMatchObject({ basis: '2000000000002', accountCount: 1, lastError: null });
    expect(JSON.parse(profile()!.values)).toMatchObject({ netMonthlyIncome: 2000 });
    // The account opened first (the other one) keeps naming the home branch.
    expect(repository.noteBankBranch).toHaveBeenCalledWith('b1', 'ADD01', expect.any(Date));
  });

  it('reads every account until one is chosen, as before', async () => {
    const { banking, pending, asked, profile } = setup({ accounts: both });
    await banking.requestProfile('b1');
    await settle();
    expect([...asked.statement].sort()).toEqual(both);
    pending.forEach((p) => p.answer());
    await settle();
    expect(profile()).toMatchObject({ basis: null, accountCount: 2 });
  });

  it('sets the figures of another account aside: "still checking", then the decision on the new one', async () => {
    const now = new Date();
    const { banking, pending, audit, profile } = setup({
      accounts: both,
      profile: { values: '{"netMonthlyIncome":1000}', fetchedAt: now, attemptedAt: now, basis: null },
    });
    expect(await decision(banking)).toBe('ELIGIBLE');

    const accounts = await banking.chooseAccount(borrower, '2000000000002', { ipAddress: '10.0.0.1' });
    expect(accounts.find((a) => a.chosenAt)?.accountNumber).toBe('2000000000002');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BORROWER_ACCOUNT_CHOSEN',
        entityId: 'b1',
        details: { accountNumber: '2000000000002', previous: null },
      }),
    );
    await settle();
    // The figures read from both accounts no longer decide; the chosen one's are on their way.
    expect(pending.map((p) => p.account)).toEqual(['2000000000002']);
    expect(await decision(banking)).toBe('BANK_CHECKING');

    pending[0]!.answer();
    await settle();
    expect(await decision(banking)).toBe('ELIGIBLE');
    expect(profile()).toMatchObject({ basis: '2000000000002', accountCount: 1 });
  });

  it('drops the other account’s figures when the chosen one cannot be read', async () => {
    const now = new Date();
    const { banking, pending, profile } = setup({
      accounts: both,
      profile: { values: '{"netMonthlyIncome":1000}', fetchedAt: now, attemptedAt: now, basis: null },
    });
    await banking.chooseAccount(borrower, '2000000000002', {});
    await settle();
    pending[0]!.fail();
    await settle();
    expect(profile()).toMatchObject({ values: '{}', basis: '2000000000002', fetchedAt: null });
    expect(profile()!.lastError).toMatch(/could not be read/);
    expect(await decision(banking)).toBe('BANK_UNAVAILABLE');
  });

  it('refuses an account the borrower does not hold, and records nothing', async () => {
    const { banking, audit } = setup({ accounts: both });
    await expect(banking.chooseAccount(borrower, '3000000000003', {})).rejects.toMatchObject({ status: 404 });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('is not recorded again when the same account is chosen twice', async () => {
    const { banking, audit } = setup({ accounts: both, chosen: '1000000000001' });
    await banking.chooseAccount(borrower, '1000000000001', {});
    expect(audit.record).not.toHaveBeenCalled();
  });
});
