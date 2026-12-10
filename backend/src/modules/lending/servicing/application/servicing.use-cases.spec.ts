import {
  configureBusinessCalendar,
  dayToIso,
  formatDay,
  formatDayEthiopic,
  type Day,
} from '#modules/lending/domain/business-date.js';
import { openLoan } from '#modules/lending/domain/engine.js';
import { formatMoney } from '#modules/lending/domain/money.js';
import { compileTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { balancesOf, type LoanRecord } from '../domain/loan.js';
import { amountDueBy } from '../domain/loan-view.js';
import { ServicingUseCases } from './servicing.use-cases.js';

const D0 = 20_000; // an arbitrary business day

/** ETB 30,000 over 90 days in three installments, ETB 5 a day, ETB 15 a day late, VAT 15%. */
const TERMS: LoanTerms = {
  version: 1,
  currency: 'ETB',
  productCode: 'BL90',
  productName: 'Business Loan 90',
  principal: '30000.00',
  durationDays: 90,
  installmentCount: 3,
  serviceFee: { type: 'FIXED', value: '25' },
  interest: { type: 'FIXED_DAILY', value: '5', basis: 'SIMPLE', afterMaturity: false },
  penaltyRules: [{ fromDay: 1, toDay: 30, type: 'FIXED', value: '15', frequency: 'DAILY' }],
  taxes: [{ name: 'VAT', ratePercent: '15', fee: true, interest: true, penalty: true }],
};

function loanRecord(id = 'loan-1'): LoanRecord {
  const { state } = openLoan(compileTerms(TERMS), D0);
  const { status, accruedThrough, ...balances } = balancesOf(state);
  return {
    ...balances,
    id,
    loanNumber: 'LN-000184',
    applicationId: 'app-1',
    borrowerId: 'b-1',
    providerId: 'p-1',
    productId: 'pr-1',
    status,
    principalAmount: state.principal,
    terms: JSON.stringify(TERMS),
    disbursementAccount: '1000234567890',
    disbursementDay: state.disbursementDay,
    maturityDay: state.maturityDay,
    accruedThrough,
    score: null,
    repaymentBehavior: null,
    closedAt: null,
    createdAt: new Date(0),
    installments: state.installments.map((i) => ({ ...i, id: `i-${i.number}`, settledAt: null })),
  };
}

const LOAN = loanRecord();
const FIRST_DUE = LOAN.installments[0]!.dueDay;
const DAY_AFTER = FIRST_DUE + 1;
const INSTALLMENT_PRINCIPAL = LOAN.installments[0]!.principalDue;

const due = (overrides: Partial<{ loanId: string; due: number }> = {}) => ({
  loanId: LOAN.id,
  loanNumber: LOAN.loanNumber,
  phone: '251911000010',
  providerId: 'p-1',
  due: INSTALLMENT_PRINCIPAL,
  ...overrides,
});

function setup(
  options: {
    dues?: Array<ReturnType<typeof due>>;
    enabled?: boolean;
    active?: boolean;
    loans?: () => Promise<LoanRecord[]>;
    unconfirmed?: boolean;
    outcome?: string;
  } = {},
) {
  const queries = { dueOn: vi.fn((_day: Day) => Promise.resolve(options.dues ?? [due()])) };
  const notifier = {
    isTemplateActive: vi.fn(() => Promise.resolve(options.active ?? true)),
    notify: vi.fn(() => Promise.resolve(options.outcome ?? 'SENT')),
  };
  const book = {
    findMany: vi.fn(options.loans ?? (() => Promise.resolve([LOAN]))),
    payoutUnconfirmed: vi.fn(() => Promise.resolve(options.unconfirmed ?? false)),
  };
  const settings = {
    notificationsEnabled: () => Promise.resolve(options.enabled ?? true),
    currency: () => Promise.resolve('ETB'),
    reminderDaysBefore: () => Promise.resolve(2),
  };
  const servicing = new ServicingUseCases(
    queries as never,
    notifier as never,
    {} as never,
    book as never,
    {} as never,
    {} as never,
    settings as never,
    {} as never,
  );
  return { servicing, queries, notifier, book };
}

describe('the days a repayment may be dated', () => {
  const NOW = D0 + 20;
  const OWED = 1_234_500;
  beforeEach(() => configureBusinessCalendar({ offsetMinutes: 180, dateOverride: dayToIso(NOW) }));
  afterAll(() => configureBusinessCalendar({ offsetMinutes: 180, dateOverride: null }));

  /** A loan paid out on D0, last moved on `lastMovement`, read on D0 + 20. */
  function dates(lastMovement: Day, maxBackdateDays = 7) {
    const book = {
      find: () => Promise.resolve(LOAN),
      earliestPaymentDay: () => Promise.resolve(lastMovement),
      // As the loan book: it refuses a day before the loan's last movement.
      owedOn: vi.fn((_id: string, day: Day) =>
        day < lastMovement ? Promise.reject(new Error('too early')) : Promise.resolve({ owed: OWED, earliest: lastMovement }),
      ),
    };
    const servicing = new ServicingUseCases(
      {} as never,
      {} as never,
      {} as never,
      book as never,
      {} as never,
      {} as never,
      { maxBackdateDays: () => Promise.resolve(maxBackdateDays) } as never,
      { assertRecord: () => Promise.resolve() } as never,
    );
    return (day: Day) => servicing.paymentDate({} as never, LOAN.id, day);
  }

  it('start at its last payment, and say so', async () => {
    const on = dates(NOW - 4);
    await expect(on(NOW - 2)).resolves.toEqual({
      owed: OWED,
      earliest: dayToIso(NOW - 4),
      earliestReason: 'LAST_PAYMENT',
      latest: dayToIso(NOW),
    });
    // An earlier day is answered, not refused: the form names the first day it takes.
    await expect(on(NOW - 5)).resolves.toMatchObject({ owed: null, earliest: dayToIso(NOW - 4) });
    await expect(on(NOW + 1)).rejects.toMatchObject({ status: 400 });
  });

  it('are today alone when the loan was paid on today', async () => {
    const on = dates(NOW);
    await expect(on(NOW)).resolves.toMatchObject({ owed: OWED, earliest: dayToIso(NOW), earliestReason: 'LAST_PAYMENT' });
    await expect(on(NOW - 2)).resolves.toMatchObject({ owed: null, earliest: dayToIso(NOW) });
  });

  it('go back to the payout, or as far as the settings allow', async () => {
    await expect(dates(D0, 30)(NOW)).resolves.toMatchObject({ earliest: dayToIso(D0), earliestReason: 'PAYOUT' });
    await expect(dates(D0)(NOW)).resolves.toMatchObject({ earliest: dayToIso(NOW - 7), earliestReason: 'SETTING' });
    await expect(dates(NOW - 4, 0)(NOW)).resolves.toMatchObject({ earliest: dayToIso(NOW), earliestReason: 'SETTING' });
  });
});

describe('the overdue notice', () => {
  it('is sent the day after an installment fell due unpaid, for everything that clears it today', async () => {
    const { servicing, queries, notifier } = setup();
    await expect(servicing.sendOverdueNotices(DAY_AFTER)).resolves.toBe(1);
    expect(queries.dueOn).toHaveBeenCalledWith(FIRST_DUE);

    // As the app's "due now": the overdue principal and every charge to today,
    // the first day's penalty among them; more than the installment's principal.
    const owed = amountDueBy(LOAN, DAY_AFTER, DAY_AFTER)!.today;
    expect(owed).toBeGreaterThan(INSTALLMENT_PRINCIPAL);
    expect(owed).toBeGreaterThan(amountDueBy(LOAN, FIRST_DUE, FIRST_DUE)!.today);
    expect(notifier.notify).toHaveBeenCalledWith({
      phone: '251911000010',
      template: 'INSTALLMENT_OVERDUE',
      vars: { amount: formatMoney(owed, 'ETB'), dueDate: formatDay(FIRST_DUE), loanNumber: 'LN-000184' },
      varsAm: { dueDate: formatDayEthiopic(FIRST_DUE) },
      entity: 'Loan',
      entityId: LOAN.id,
      providerId: 'p-1',
    });
  });

  it('goes once per loan, however many of its installments fell due that day', async () => {
    const { servicing, notifier } = setup({ dues: [due(), due()] });
    await expect(servicing.sendOverdueNotices(DAY_AFTER)).resolves.toBe(1);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
  });

  it('falls back to the installment’s principal when the loan cannot be read', async () => {
    const { servicing, notifier } = setup({ loans: () => Promise.reject(new Error('timeout')) });
    await servicing.sendOverdueNotices(DAY_AFTER);
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ vars: expect.objectContaining({ amount: formatMoney(INSTALLMENT_PRINCIPAL, 'ETB') }) }),
    );
  });

  it('asks nothing while the bank checks whether the payout arrived', async () => {
    const { servicing, notifier } = setup({ unconfirmed: true });
    await expect(servicing.sendOverdueNotices(DAY_AFTER)).resolves.toBe(0);
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('counts only the messages that went out', async () => {
    const { servicing, notifier } = setup({ outcome: 'FAILED' });
    await expect(servicing.sendOverdueNotices(DAY_AFTER)).resolves.toBe(0);
    expect(notifier.notify).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['notifications are off', { enabled: false }],
    ['its template is switched off', { active: false }],
  ])('is not sent, nor are loans read, when %s', async (_label, options) => {
    const { servicing, queries, notifier } = setup(options);
    await expect(servicing.sendOverdueNotices(DAY_AFTER)).resolves.toBe(0);
    expect(queries.dueOn).not.toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
  });
});
