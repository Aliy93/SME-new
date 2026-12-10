import type { ApprovalHandler } from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { configureBusinessCalendar, isoToDay } from '#modules/lending/domain/business-date.js';
import { SERVICING_ACTIONS } from './servicing-actions.js';
import { ServicingApprovalHandlers } from './servicing-approval.handlers.js';

const MAKER = { userId: 'u-1', username: 'officer', permissions: [], attributes: {} } as unknown as Principal;
const LOAN = {
  id: 'loan-1',
  loanNumber: 'LN-000184',
  status: 'ACTIVE',
  providerId: 'p-1',
  principalOutstanding: 0,
  interestOutstanding: 0,
  feeOutstanding: 0,
  penaltyOutstanding: 0,
  taxOutstanding: 0,
};
/** The loan owes 5,000.00 today, and owed 4,900.00 three days ago. */
const OWED: Record<string, number> = { '2026-12-09': 500_000, '2026-12-06': 490_000 };

function setup(options: { walletWaiting?: boolean } = {}) {
  const handlers = new Map<string, ApprovalHandler>();
  const book = {
    find: () => Promise.resolve(LOAN),
    assertPayoutSettled: () => Promise.resolve(),
    assertReferenceFree: () => Promise.resolve(),
    owedOn: vi.fn((_id: string, day: number) =>
      Promise.resolve({
        owed: Object.entries(OWED).find(([iso]) => isoToDay(iso) === day)?.[1] ?? 0,
        earliest: isoToDay('2026-12-01'),
      }),
    ),
    previewGiveBack: () => Promise.resolve(null),
    repay: vi.fn(() => Promise.resolve({ repayment: { id: 'r-1', receiptNo: 'RC-000001' } })),
  };
  const payments = {
    assertNoneWaiting: vi.fn(() =>
      options.walletWaiting ? Promise.reject(new Error('The borrower is paying from the wallet right now.')) : Promise.resolve(),
    ),
    unbooked: () => Promise.resolve({ rows: [], total: 0 }),
    notifyAfterRepayment: vi.fn(),
  };
  new ServicingApprovalHandlers(
    { register: (handler: ApprovalHandler) => handlers.set(handler.action, handler) } as never,
    { run: (fn: () => Promise<unknown>) => fn() } as never,
    book as never,
    payments as never,
    { link: vi.fn() } as never,
    {
      manualRepaymentLimit: () => Promise.resolve(0),
      maxBackdateDays: () => Promise.resolve(7),
      receiptRequired: () => Promise.resolve(false),
      currency: () => Promise.resolve('ETB'),
    } as never,
    { assertRecord: () => Promise.resolve() } as never,
  ).onModuleInit();
  const manual = handlers.get(SERVICING_ACTIONS.manualRepayment)!;
  const payload = (amount: string, paidOn = '2026-12-09') => ({
    loanId: 'loan-1',
    amount,
    reference: 'SLIP-1',
    source: 'CASH',
    paidOn,
  });
  return { manual, payload, book, payments };
}

describe('a repayment staff record', () => {
  beforeEach(() => configureBusinessCalendar({ offsetMinutes: 180, dateOverride: '2026-12-09' }));
  afterAll(() => configureBusinessCalendar({ offsetMinutes: 180, dateOverride: null }));

  it('may be everything the loan owes, and not a cent more', async () => {
    const { manual, payload } = setup();
    await expect(manual.describe(payload('5000.00'), MAKER)).resolves.toMatchObject({ resourceId: 'loan-1' });
    await expect(manual.describe(payload('5000.01'), MAKER)).rejects.toMatchObject({
      status: 400,
      field: 'amount',
      message: 'This loan owes ETB 5,000.00 today. A repayment cannot be more than that.',
    });
  });

  it('is held to what the loan owed on the day it was paid', async () => {
    const { manual, payload } = setup();
    await expect(manual.describe(payload('4900.00', '2026-12-06'), MAKER)).resolves.toBeDefined();
    await expect(manual.describe(payload('5000.00', '2026-12-06'), MAKER)).rejects.toThrow(/owed ETB 4,900\.00 on /);
  });

  it('is refused while the borrower pays from the wallet', async () => {
    const { manual, payload } = setup({ walletWaiting: true });
    await expect(manual.describe(payload('100'), MAKER)).rejects.toThrow(/from the wallet/);
  });

  it('is held to what the loan owes again when it is approved, and the checker sees it coming', async () => {
    const { manual, payload, book } = setup();
    const present = async (amount: string, status: string) =>
      (await manual.present!(payload(amount), { status, resourceId: 'loan-1', before: null, after: null })).impact.join(' ');
    expect(await present('5000', 'PENDING')).not.toMatch(/will be refused/);
    expect(await present('5000.01', 'PENDING')).toMatch(/owes only ETB 5,000\.00.*approving will be refused/);
    expect(await present('5000.01', 'APPROVED')).not.toMatch(/will be refused/);

    await manual.execute(payload('100'), MAKER);
    expect(book.repay).toHaveBeenCalledWith(expect.objectContaining({ amount: 10_000, refuseExcess: true }));
  });
});
