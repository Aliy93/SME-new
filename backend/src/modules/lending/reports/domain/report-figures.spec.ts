import { isoToDay } from '#modules/lending/domain/business-date.js';
import { principalPositions } from './principal-series.js';
import {
  accruedThrough,
  aging,
  borrowerAging,
  classification,
  collections,
  dashboardMovement,
  fundUtilization,
  loanStatusSummary,
  movementTotals,
  nplPrincipal,
  overview,
  portfolio,
  productPerformance,
  regulatoryRow,
  sumClassification,
  type ActiveLoanRow,
  type RegulatoryLoan,
} from './report-figures.js';

const D = isoToDay;

function loan(over: Partial<ActiveLoanRow>): ActiveLoanRow {
  return {
    id: 'l1',
    loanNumber: 'LN-1',
    providerId: 'p1',
    providerName: 'Lender One',
    productId: 'pr1',
    borrowerId: 'b1',
    borrowerName: 'Abebe Kebede',
    borrowerPhone: '251911000001',
    disbursementAccount: '1000001',
    daysPastDue: 0,
    principal: 100_000,
    interest: 1_000,
    fee: 2_000,
    penalty: 0,
    tax: 300,
    overduePrincipal: 0,
    accruedThrough: D('2026-11-09'),
    ...over,
  };
}

const providers = [
  { id: 'p1', name: 'Lender One', reservedFunds: 5_000, nplThresholdDays: 90 },
  { id: 'p2', name: 'Lender Two', reservedFunds: 0, nplThresholdDays: 60 },
];

describe('portfolio', () => {
  it('adds the book per provider with PAR, NPL borrowers and the oldest accrual', () => {
    const rows = portfolio(
      providers,
      [
        loan({}),
        loan({ id: 'l2', borrowerId: 'b2', daysPastDue: 35, principal: 50_000, accruedThrough: D('2026-11-01') }),
        loan({ id: 'l3', borrowerId: 'b3', daysPastDue: 95, principal: 20_000 }),
        loan({ id: 'l4', providerId: 'p2', borrowerId: 'b4', daysPastDue: 61 }),
      ],
      new Map([['p1', 900_000]]),
    );
    expect(rows[0]).toMatchObject({
      activeLoans: 3,
      principal: 170_000,
      par1: 70_000,
      par30: 70_000,
      par90: 20_000,
      nplBorrowers: 1,
      cash: 900_000,
      reserved: 5_000,
      accruedThrough: '2026-11-01',
    });
    expect(rows[0]!.totalOutstanding).toBe(170_000 + 3 * (1_000 + 2_000 + 300));
    expect(rows[1]).toMatchObject({ activeLoans: 1, nplBorrowers: 1, cash: 0 });
  });
});

describe('aging and classification', () => {
  const loans = [
    loan({}),
    loan({ id: 'l2', daysPastDue: 15 }),
    loan({ id: 'l3', daysPastDue: 100 }),
    loan({ id: 'l4', daysPastDue: 400, providerId: 'p2' }),
  ];

  it('puts each loan in one DPD bucket', () => {
    expect(aging(loans).map((b) => b.loans)).toEqual([1, 1, 0, 0, 1, 1]);
  });

  it('classifies every active loan and sums across providers', () => {
    const rows = classification(providers, loans);
    expect(rows[0]!.classes.PASS.loans).toBe(2);
    expect(rows[0]!.classes.SUBSTANDARD.loans).toBe(1);
    expect(rows[1]!.classes.LOSS.loans).toBe(1);
    const total = sumClassification(rows);
    expect(total.total.loans).toBe(4);
    expect(nplPrincipal(total)).toBe(200_000);
  });
});

describe('borrower aging', () => {
  const loans = [
    loan({ id: 'a', borrowerId: 'b1', daysPastDue: 5 }),
    loan({ id: 'b', borrowerId: 'b1', daysPastDue: 40, loanNumber: 'LN-2', providerName: 'Lender Two' }),
    loan({ id: 'c', borrowerId: 'b2', borrowerName: 'Sara', borrowerPhone: '251922000002', daysPastDue: 0 }),
  ];

  it('rolls loans up per borrower at their worst arrears and leaves out the current ones', () => {
    const rows = borrowerAging(loans, {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      borrowerId: 'b1',
      daysPastDue: 40,
      worstLoanId: 'b',
      classification: 'SPECIAL_MENTION',
      providers: ['Lender One', 'Lender Two'],
      principal: 200_000,
    });
  });

  it('lists a chosen class, current ones included, and searches by name or phone', () => {
    expect(borrowerAging(loans, { classification: 'PASS' }).map((r) => r.borrowerId)).toEqual(['b2']);
    expect(borrowerAging(loans, { classification: 'PASS', q: 'sara' })).toHaveLength(1);
    expect(borrowerAging(loans, { classification: 'PASS', q: '0922000002', phone: '251922000002' })).toHaveLength(1);
    expect(borrowerAging(loans, { classification: 'PASS', q: 'nobody' })).toHaveLength(0);
  });
});

describe('collections and overview', () => {
  const day = (iso: string, amount: number) => ({
    day: D(iso),
    receipts: 1,
    amount,
    principal: amount - 100,
    interest: 100,
    fee: 0,
    penalty: 0,
    tax: 0,
    excess: 0,
  });

  it('lists receipts per provider and day, latest first, next to the principal still owed that day', () => {
    const positions = principalPositions(
      [
        { providerId: 'p1', loanId: 'l1', day: D('2026-10-20'), amount: 10_000 },
        { providerId: 'p1', loanId: 'l1', day: D('2026-11-02'), amount: -400 },
        { providerId: 'p2', loanId: 'l9', day: D('2026-10-25'), amount: 5_000 },
      ],
      [
        { providerId: 'p1', day: D('2026-11-01') },
        { providerId: 'p1', day: D('2026-11-02') },
        { providerId: 'p2', day: D('2026-11-02') },
      ],
    );
    const { rows, total } = collections(
      [
        { provider: { id: 'p2', name: 'Lender Two' }, days: [day('2026-11-02', 100)] },
        { provider: { id: 'p1', name: 'Lender One' }, days: [day('2026-11-01', 300), day('2026-11-02', 500)] },
      ],
      positions,
    );
    expect(rows.map((r) => [r.date, r.providerName, r.outstandingPrincipal, r.outstandingLoans])).toEqual([
      ['2026-11-02', 'Lender One', 9_600, 1],
      ['2026-11-02', 'Lender Two', 5_000, 1],
      ['2026-11-01', 'Lender One', 10_000, 1],
    ]);
    // Balances are as of a day: the total adds the money received, not them.
    expect(total).toEqual({ receipts: 3, amount: 900, principal: 600, interest: 300, fee: 0, penalty: 0, tax: 0, excess: 0 });
  });

  it('adds up what was lent and received without building a trend', () => {
    expect(movementTotals([{ day: D('2026-11-02'), amount: 1_000, loans: 2 }], 2, [day('2026-11-03', 400)])).toEqual({
      disbursed: { amount: 1_000, loans: 2, borrowers: 2 },
      collected: { receipts: 1, amount: 400, principal: 300, interest: 100, fee: 0, penalty: 0, tax: 0, excess: 0 },
    });
  });

  it('states balances as of the oldest accrual', () => {
    expect(accruedThrough([loan({ accruedThrough: D('2026-11-09') }), loan({ accruedThrough: D('2026-11-02') })])).toBe(
      '2026-11-02',
    );
    expect(accruedThrough([loan({ accruedThrough: null })])).toBeNull();
  });

  it('fills a trend with empty days', () => {
    const report = overview(
      D('2026-11-01'),
      D('2026-11-03'),
      'day',
      [{ day: D('2026-11-02'), amount: 1_000, loans: 2 }],
      2,
      [day('2026-11-03', 400)],
    );
    expect(report.disbursed).toEqual({ amount: 1_000, loans: 2, borrowers: 2 });
    expect(report.trend).toEqual([
      { period: '2026-11-01', disbursed: 0, collected: 0 },
      { period: '2026-11-02', disbursed: 1_000, collected: 0 },
      { period: '2026-11-03', disbursed: 0, collected: 400 },
    ]);
  });

  it('splits the dashboard into today, this month and the last fortnight', () => {
    const T = D('2026-11-10');
    const movement = dashboardMovement(
      T,
      D('2026-11-01'),
      [
        { day: T, amount: 700, loans: 1 },
        { day: D('2026-10-30'), amount: 900, loans: 1 },
      ],
      [day('2026-11-10', 200), day('2026-11-03', 100)],
    );
    expect(movement.today).toEqual({ disbursed: 700, collected: 200 });
    expect(movement.month.disbursed).toBe(700);
    expect(movement.month.collected.amount).toBe(300);
    expect(movement.chart).toHaveLength(14);
    expect(movement.chart[0]!.date).toBe('2026-10-28');
    expect(movement.chart.find((c) => c.date === '2026-10-30')?.disbursed).toBe(900);
  });
});

describe('funds, products and status', () => {
  it('counts reserved funds as committed', () => {
    const [p] = portfolio([providers[0]!], [loan({})], new Map([['p1', 400_000]]));
    const row = fundUtilization(p!, { capital: 500_000, disbursed: 100_000, principalRecovered: 0 });
    expect(row.available).toBe(395_000);
    expect(row.utilization).toBeCloseTo(105_000 / 500_000);
  });

  it('leaves out drafts without loans', () => {
    const rows = productPerformance(
      [
        { id: 'pr1', name: 'Quick', status: 'ACTIVE', providerName: 'Lender One' },
        { id: 'pr2', name: 'Draft', status: 'DRAFT', providerName: 'Lender One' },
      ],
      [{ productId: 'pr1', status: 'PAID_OFF', loans: 3, amount: 300_000 }],
      [loan({ daysPastDue: 31 })],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ disbursedLoans: 3, paidOffLoans: 3, activeLoans: 1, pastDueLoans: 1, par30: 100_000 });
  });

  it('splits active loans into current and past due', () => {
    const rows = loanStatusSummary(new Map([['ACTIVE', 5], ['PAID_OFF', 2]]), 2);
    expect(rows.slice(0, 2).map((r) => r.loans)).toEqual([3, 2]);
    expect(rows.find((r) => r.key === 'PAID_OFF')?.loans).toBe(2);
  });
});

describe('regulatory register', () => {
  const base: RegulatoryLoan = {
    id: 'l2',
    loanNumber: 'LN-2',
    status: 'PAID_OFF',
    providerId: 'p1',
    providerName: 'Lender One',
    productName: 'Quick',
    borrowerId: 'b1',
    borrowerName: 'Abebe Kebede Tesfaye Alemu',
    borrowerPhone: '251911000001',
    terms: 'not json',
    disbursementAccount: '1000001',
    disbursementDay: D('2026-10-01'),
    maturityDay: D('2026-10-31'),
    closedDay: D('2026-10-20'),
    requestedAmount: 120_000,
    principalAmount: 100_000,
    principal: 0,
    interest: 0,
    fee: 0,
    penalty: 0,
    tax: 0,
    daysPastDue: 0,
    score: 72,
    profileValues: JSON.stringify({ region: ' Addis Ababa ', netMonthlyIncome: 15000 }),
  };

  it('splits the name, reads the profile, and counts the loan cycle per provider', () => {
    const row = regulatoryRow(base, { t1: 'TIN-1' }, [
      { id: 'l0', providerId: 'p2' },
      { id: 'l1', providerId: 'p1' },
      { id: 'l2', providerId: 'p1' },
    ]);
    expect(row).toMatchObject({
      firstName: 'Abebe',
      middleName: 'Kebede',
      lastName: 'Tesfaye Alemu',
      region: 'Addis Ababa',
      monthlyIncome: 15000,
      classification: 'Closed',
      settlementDate: '2026-10-20',
      loanCycle: 2,
      durationDays: null,
      documents: { t1: 'TIN-1' },
      facility: 'OTHER',
    });
    expect(regulatoryRow({ ...base, productName: 'Merchant working capital' }, {}, []).facility).toBe('WORKING_CAPITAL');
  });
});
