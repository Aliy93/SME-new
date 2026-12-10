import { Logger } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { LendingMaintenance } from './lending-maintenance.service.js';

/** 07:00 and 10:00 in Addis Ababa (UTC+3), the business calendar's offset. */
const BEFORE_HOUR = new Date('2026-11-24T04:00:00Z');
const AFTER_HOUR = new Date('2026-11-24T07:00:00Z');

function setup(options: { claimFree?: boolean; accrued?: number; expired?: number; expireStale?: () => Promise<number> } = {}) {
  const claims = { claim: vi.fn(() => Promise.resolve(options.claimFree ?? true)) };
  const servicing = {
    sendDueReminders: vi.fn(() => Promise.resolve(3)),
    sendOverdueNotices: vi.fn(() => Promise.resolve(2)),
  };
  const documents = { sendExpiryReminders: vi.fn(() => Promise.resolve(1)) };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const book = {
    accrueAll: vi.fn(() =>
      Promise.resolve({ processed: options.accrued ?? 0, posted: 0, failed: 0, nplFlagged: 0, errors: [] }),
    ),
  };
  const maintenance = new LendingMaintenance(
    claims,
    { expireStale: options.expireStale ?? (() => Promise.resolve(options.expired ?? 0)) } as never,
    { processQueue: () => Promise.resolve({ attempted: 0, markedUnknown: 0, results: {}, paused: false }) } as never,
    book as never,
    servicing as never,
    documents as never,
    { purgeUnlinked: () => Promise.resolve(0) } as never,
    { run: () => Promise.resolve({ sent: 0, failed: 0, skipped: 0 }) } as never,
    { learnMissingBranches: () => Promise.resolve(0), matchBranchesToList: () => Promise.resolve(0) } as never,
    { reminderHour: () => Promise.resolve(9) } as never,
    audit as never,
    { sweep: () => Promise.resolve({ movedOn: 0, lapsed: 0 }) } as never,
  );
  return { maintenance, claims, servicing, documents, audit, book };
}

const principal = (providerId?: string): Principal =>
  ({
    userId: 'u-1',
    username: 'finance',
    sessionId: 's-1',
    roles: [],
    permissions: [],
    attributes: providerId ? { providerId } : {},
    mfaVerified: true,
    authMethod: 'password',
  });

describe('a maintenance pass', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not text borrowers, or spend the day’s claim, before the reminder hour', async () => {
    vi.setSystemTime(BEFORE_HOUR);
    const { maintenance, claims, servicing } = setup();
    const summary = await maintenance.run();
    // Clearing old receipts texts nobody, so it does not wait for the hour.
    expect(claims.claim.mock.calls.map((c: unknown[]) => c[0])).toEqual(['receiptCleanup', 'borrowerBranches']);
    expect(servicing.sendDueReminders).not.toHaveBeenCalled();
    expect(servicing.sendOverdueNotices).not.toHaveBeenCalled();
    expect(summary.reminders).toBeNull();
    expect(summary.overdueNotices).toBeNull();
  });

  it('sends the reminders and overdue notices once the hour has come and the day’s claim is free', async () => {
    vi.setSystemTime(AFTER_HOUR);
    const { maintenance, claims, audit, servicing } = setup();
    const summary = await maintenance.run();
    expect(claims.claim.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      'reminders',
      'overdueNotices',
      'documentReminders',
      'receiptCleanup',
      'borrowerBranches',
    ]);
    expect(servicing.sendOverdueNotices).toHaveBeenCalledWith(expect.any(Number));
    expect(summary).toMatchObject({
      reminders: 3,
      overdueNotices: 2,
      documentReminders: 1,
      businessDate: '2026-11-24',
    });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'MAINTENANCE_RUN' }));
  });

  it('leaves reminders to whoever took the day’s claim first', async () => {
    vi.setSystemTime(AFTER_HOUR);
    const { maintenance, servicing } = setup({ claimFree: false });
    const summary = await maintenance.run();
    expect(servicing.sendDueReminders).not.toHaveBeenCalled();
    expect(servicing.sendOverdueNotices).not.toHaveBeenCalled();
    expect(summary.reminders).toBeNull();
    expect(summary.overdueNotices).toBeNull();
  });

  it('writes nothing to the audit trail when the pass changed nothing', async () => {
    vi.setSystemTime(BEFORE_HOUR);
    const { maintenance, audit } = setup();
    await maintenance.run();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('skips a second pass while one is still running in this process', async () => {
    vi.setSystemTime(BEFORE_HOUR);
    let release: (value: number) => void = () => undefined;
    const { maintenance } = setup({ expireStale: () => new Promise<number>((resolve) => (release = resolve)) });
    const first = maintenance.run();
    const second = await maintenance.run();
    expect(second.skipped).toMatch(/already running/);
    release(0);
    expect((await first).skipped).toBeUndefined();
  });
});

describe('running the accrual batch by hand', () => {
  it('is for platform finance staff only', async () => {
    const { maintenance, book } = setup();
    await expect(maintenance.accrueAs(principal('prov-1'))).rejects.toMatchObject({ status: 403 });
    expect(book.accrueAll).not.toHaveBeenCalled();
  });

  it('runs the batch and records who ran it', async () => {
    const { maintenance, audit } = setup({ accrued: 12 });
    const result = await maintenance.accrueAs(principal());
    expect(result.processed).toBe(12);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'ACCRUAL_BATCH_RUN', actorId: 'u-1' }));
  });
});
