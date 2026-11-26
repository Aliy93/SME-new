import { bookHeadline, loanStanding, standingRule, type LoanStanding } from './book-figures.js';
import type { ActiveLoanRow } from './report-figures.js';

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
    accruedThrough: null,
    ...over,
  };
}

describe('where a loan stands', () => {
  it.each([
    ['ACTIVE', 0, 'CURRENT'],
    ['ACTIVE', 1, 'OVERDUE'],
    ['ACTIVE', 89, 'OVERDUE'],
    ['ACTIVE', 90, 'NPL'],
    ['ACTIVE', 400, 'NPL'],
    ['PAID_OFF', 0, 'PAID_OFF'],
    ['WRITTEN_OFF', 200, 'WRITTEN_OFF'],
  ])('%s, %i days past due, with a 90-day threshold: %s', (status, days, standing) => {
    expect(loanStanding(status, days, 90)).toBe(standing);
  });

  it('reads the provider’s own NPL threshold', () => {
    expect(loanStanding('ACTIVE', 60, 60)).toBe('NPL');
    expect(loanStanding('ACTIVE', 59, 60)).toBe('OVERDUE');
  });

  it('has no standing for a loan that never paid out or came back', () => {
    for (const status of ['PENDING_DISBURSEMENT', 'DISBURSEMENT_FAILED', 'REVERSED']) {
      expect(loanStanding(status, 0, 90)).toBeNull();
    }
  });

  it('filters exactly the loans it names', () => {
    const fits = (standing: LoanStanding, status: string, days: number, threshold: number) => {
      const rule = standingRule(standing, threshold);
      return (
        rule.status === status &&
        (rule.minDays === undefined || days >= rule.minDays) &&
        (rule.maxDays === undefined || days < rule.maxDays)
      );
    };
    for (const threshold of [30, 60, 90]) {
      for (const days of [0, 1, 29, 30, 59, 60, 89, 90, 365]) {
        for (const status of ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF']) {
          const standing = loanStanding(status, days, threshold);
          for (const each of ['CURRENT', 'OVERDUE', 'NPL', 'PAID_OFF', 'WRITTEN_OFF'] as const) {
            expect(fits(each, status, days, threshold), `${each} ${status} ${days}/${threshold}`).toBe(standing === each);
          }
        }
      }
    }
  });
});

describe('the book headline', () => {
  it('adds what is outstanding, what of it is past due, and what is non-performing', () => {
    const owed = 100_000 + 1_000 + 2_000 + 300;
    const headline = bookHeadline([
      loan({}),
      loan({ id: 'l2', daysPastDue: 12 }),
      loan({ id: 'l3', daysPastDue: 95, principal: 50_000 }),
    ]);
    expect(headline.outstanding).toEqual({ loans: 3, principal: 250_000, amount: owed * 2 + owed - 50_000 });
    expect(headline.overdue).toEqual({ loans: 2, principal: 150_000, amount: owed + owed - 50_000 });
    expect(headline.npl).toEqual({ loans: 1, principal: 50_000, amount: owed - 50_000 });
  });

  it('is zero for an empty book', () => {
    expect(bookHeadline([]).outstanding).toEqual({ loans: 0, principal: 0, amount: 0 });
  });
});
