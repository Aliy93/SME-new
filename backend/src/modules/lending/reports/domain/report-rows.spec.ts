import { isoToDay } from '#modules/lending/domain/business-date.js';
import {
  loanReportRow,
  outcomeStatuses,
  payoutOutcome,
  PAYOUT_OUTCOMES,
  type LoanReportRecord,
} from './report-rows.js';

const D = isoToDay;

const record = (over: Partial<LoanReportRecord> = {}): LoanReportRecord => ({
  id: 'l1',
  loanNumber: 'LN-1',
  status: 'ACTIVE',
  providerId: 'p1',
  providerName: 'Lender One',
  nplThresholdDays: 90,
  productName: 'Quick',
  borrowerId: 'b1',
  borrowerName: 'Abebe Kebede',
  borrowerPhone: '251911000001',
  account: '1000001',
  disbursementDay: D('2026-10-01'),
  maturityDay: D('2026-10-31'),
  principalAmount: 100_000,
  principal: 60_000,
  interest: 1_000,
  fee: 2_000,
  penalty: 500,
  tax: 300,
  credit: 0,
  daysPastDue: 26,
  interestAccrued: 4_000,
  feeCharged: 2_000,
  penaltyAccrued: 500,
  principalPaid: 40_000,
  writtenOff: 0,
  accruedThroughDay: D('2026-11-26'),
  ...over,
});

describe('a row of the loan report', () => {
  it('shows an active loan with what it owes, its days past due, standing and class', () => {
    expect(loanReportRow(record())).toMatchObject({
      loanNumber: 'LN-1',
      standing: 'OVERDUE',
      classification: 'PASS',
      disbursementDate: '2026-10-01',
      maturityDate: '2026-10-31',
      totalOutstanding: 63_800,
      daysPastDue: 26,
      accruedThrough: '2026-11-26',
    });
    expect(loanReportRow(record({ daysPastDue: 120 }))).toMatchObject({ standing: 'NPL', classification: 'SUBSTANDARD' });
  });

  it('owes nothing once closed, whatever is left in a stored balance', () => {
    const row = loanReportRow(record({ status: 'PAID_OFF', credit: 700 }));
    expect(row).toMatchObject({
      standing: 'PAID_OFF',
      classification: null,
      principal: 0,
      penalty: 0,
      totalOutstanding: 0,
      daysPastDue: 0,
      // An overpayment is still held for the borrower.
      overpayment: 700,
    });
    expect(loanReportRow(record({ status: 'WRITTEN_OFF', writtenOff: 60_000 })).writtenOff).toBe(60_000);
  });
});

describe('payout outcomes', () => {
  it('reads each loan status as one outcome', () => {
    expect(payoutOutcome('ACTIVE')).toBe('PAID_OUT');
    expect(payoutOutcome('PAID_OFF')).toBe('PAID_OUT');
    expect(payoutOutcome('WRITTEN_OFF')).toBe('PAID_OUT');
    expect(payoutOutcome('DISBURSEMENT_FAILED')).toBe('FAILED');
    expect(payoutOutcome('PENDING_DISBURSEMENT')).toBe('AWAITING');
    expect(payoutOutcome('REVERSED')).toBe('RETURNED');
  });

  it('filters by the same statuses it reads', () => {
    for (const outcome of PAYOUT_OUTCOMES) {
      for (const status of outcomeStatuses(outcome)) expect(payoutOutcome(status)).toBe(outcome);
    }
  });
});
