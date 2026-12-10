import { describe, expect, it } from 'vitest';
import {
  buildFeatures,
  decideEligibility,
  NOT_ON_LIST_MESSAGE,
  type EligibilityFacts,
  type ProductFacts,
} from './eligibility.js';

const product = (extra: Partial<ProductFacts> = {}): ProductFacts => ({
  id: 'prod-1',
  name: 'Working capital',
  providerId: 'prov-1',
  available: true,
  minAmount: 100_000,
  maxAmount: 5_000_000,
  allowConcurrentLoans: false,
  requiresScoring: false,
  eligibilityListId: null,
  eligibilityFilter: null,
  cycleUnreadable: false,
  cycle: null,
  tiers: [],
  ...extra,
});

const facts = (extra: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  product: product(),
  settings: { applicationsEnabled: true, disbursementsEnabled: true, refuseAfterWriteOff: true, maxOpenLoans: 3 },
  borrower: { status: 'ACTIVE', isNpl: false },
  writtenOffLoans: 0,
  onList: null,
  openLoans: [],
  pendingApplications: [],
  features: buildFeatures([], {}, []),
  scoringModel: [],
  bankChecking: false,
  ...extra,
});

describe('decideEligibility', () => {
  it('offers the product maximum, in whole currency units, to a clean borrower', () => {
    const result = decideEligibility(facts());
    expect(result).toMatchObject({ eligible: true, maxAmount: 5_000_000, minAmount: 100_000 });
  });

  it('refuses in SME order: product, pause, status, NPL, write-off, list', () => {
    expect(decideEligibility(facts({ product: product({ available: false }) })).reason).toMatch(/not available/);
    expect(
      decideEligibility(
        facts({ settings: { applicationsEnabled: false, disbursementsEnabled: true, refuseAfterWriteOff: true, maxOpenLoans: 3 } }),
      ).reason,
    ).toMatch(/applications are paused/);
    // Nothing is sent to core banking, so nothing is lent: refused ahead of anything about the borrower.
    expect(
      decideEligibility(
        facts({
          settings: { applicationsEnabled: true, disbursementsEnabled: false, refuseAfterWriteOff: true, maxOpenLoans: 3 },
          borrower: { status: 'BLOCKED', isNpl: true },
        }),
      ),
    ).toMatchObject({ eligible: false, reasonCode: 'DISBURSEMENTS_PAUSED', reason: expect.stringMatching(/Loans are paused/), maxAmount: 0 });
    expect(decideEligibility(facts({ borrower: { status: 'BLOCKED', isNpl: false } })).reason).toMatch(/cannot apply/);
    expect(decideEligibility(facts({ borrower: { status: 'ACTIVE', isNpl: true } })).reason).toMatch(/seriously overdue/);
    expect(decideEligibility(facts({ writtenOffLoans: 1 })).reason).toMatch(/not repaid/);
    expect(
      decideEligibility(facts({ product: product({ eligibilityListId: 'l1' }), onList: false })).reason,
    ).toBe(NOT_ON_LIST_MESSAGE);
  });

  it('gives every answer a code the borrower app can translate', () => {
    expect(decideEligibility(facts())).toMatchObject({ reasonCode: 'ELIGIBLE', reasonParams: {} });
    expect(decideEligibility(facts({ borrower: { status: 'ACTIVE', isNpl: true } })).reasonCode).toBe(
      'SERIOUSLY_OVERDUE',
    );
    expect(decideEligibility(facts({ product: product({ eligibilityListId: 'l1' }), onList: false })).reasonCode).toBe(
      'NOT_ON_LIST',
    );
  });

  it('counts principal still owed to the provider and applications awaiting review against the limit', () => {
    const result = decideEligibility(
      facts({
        product: product({ allowConcurrentLoans: true }),
        openLoans: [
          {
            productId: 'other',
            providerId: 'prov-1',
            status: 'ACTIVE',
            principalAmount: 3_000_000,
            principalOutstanding: 2_000_000,
            productName: 'Other',
            allowConcurrentLoans: true,
          },
        ],
        pendingApplications: [
          { productId: 'third', providerId: 'prov-1', requestedAmount: 1_000_050, status: 'SUBMITTED', productName: 'Third' },
        ],
      }),
    );
    // 5,000,000 − 2,000,000 − 1,000,050, floored to whole units.
    expect(result).toMatchObject({ eligible: true, maxAmount: 1_999_900 });
    expect(result.limits.outstandingWithProvider).toBe(3_000_050);
  });

  it('holds one application at a time waiting for documents with a lender', () => {
    const waiting = { productId: 'third', providerId: 'prov-1', requestedAmount: 1_000_000, status: 'AWAITING_DOCUMENTS', productName: 'Third' };
    const sameLender = decideEligibility(facts({ product: product({ allowConcurrentLoans: true }), pendingApplications: [waiting] }));
    expect(sameLender).toMatchObject({
      eligible: false,
      reasonCode: 'AWAITING_DOCUMENTS',
      reasonParams: { product: 'Third' },
    });

    // Another lender still lends, with the waiting amount counted only where it was asked.
    const elsewhere = decideEligibility(
      facts({ product: product({ allowConcurrentLoans: true }), pendingApplications: [{ ...waiting, providerId: 'prov-2' }] }),
    );
    expect(elsewhere.eligible).toBe(true);
    expect(elsewhere.limits.outstandingWithProvider).toBe(0);
  });

  it('keeps the limit standing while an open loan or application holds the borrower back', () => {
    const waiting = { productId: 'prod-1', providerId: 'prov-1', requestedAmount: 1_000_000, status: 'AWAITING_DOCUMENTS', productName: 'Working capital' };
    const applied = decideEligibility(facts({ product: product({ allowConcurrentLoans: true }), pendingApplications: [waiting] }));
    expect(applied).toMatchObject({ eligible: false, reasonCode: 'AWAITING_DOCUMENTS', maxAmount: 0 });
    expect(applied.limits).toMatchObject({ ceiling: 5_000_000, outstandingWithProvider: 1_000_000 });

    const open = {
      productId: 'prod-1',
      providerId: 'prov-1',
      status: 'ACTIVE',
      principalAmount: 3_000_000,
      principalOutstanding: 2_500_000,
      productName: 'Working capital',
      allowConcurrentLoans: true,
    };
    const repaying = decideEligibility(facts({ product: product({ allowConcurrentLoans: true }), openLoans: [open] }));
    expect(repaying).toMatchObject({ eligible: false, reasonCode: 'ALREADY_OPEN', maxAmount: 0 });
    expect(repaying.limits).toMatchObject({ ceiling: 5_000_000, outstandingWithProvider: 2_500_000 });

    // A limit the borrower does not reach stays zero behind the same refusal.
    const scored = decideEligibility(
      facts({ product: product({ allowConcurrentLoans: true, requiresScoring: true }), openLoans: [open] }),
    );
    expect(scored).toMatchObject({ reasonCode: 'ALREADY_OPEN' });
    expect(scored.limits.ceiling).toBe(0);
  });

  it('counts an application waiting for documents among the open loans and applications', () => {
    const result = decideEligibility(
      facts({
        product: product({ allowConcurrentLoans: true }),
        settings: { applicationsEnabled: true, disbursementsEnabled: true, refuseAfterWriteOff: true, maxOpenLoans: 1 },
        pendingApplications: [
          { productId: 'elsewhere', providerId: 'prov-2', requestedAmount: 1_000_000, status: 'AWAITING_DOCUMENTS', productName: 'Elsewhere' },
        ],
      }),
    );
    expect(result).toMatchObject({ eligible: false, reasonCode: 'TOO_MANY_OPEN' });
  });

  it('refuses a second loan alongside one that does not allow concurrency', () => {
    const result = decideEligibility(
      facts({
        product: product({ allowConcurrentLoans: true }),
        openLoans: [
          {
            productId: 'excl',
            providerId: 'prov-2',
            status: 'ACTIVE',
            principalAmount: 100_000,
            principalOutstanding: 100_000,
            productName: 'Exclusive',
            allowConcurrentLoans: false,
          },
        ],
      }),
    );
    expect(result.reason).toBe('Your Exclusive loan must be repaid before you take another loan.');
  });

  it('caps by the score tier and refuses without the bank figures a model needs', () => {
    const scored = product({
      requiresScoring: true,
      tiers: [
        { minScore: 0, maxScore: 49, maxAmount: '1000' },
        { minScore: 50, maxScore: 100, maxAmount: '20000' },
      ],
    });
    const model = [
      { name: 'Income', weight: 100, rules: [{ field: 'netMonthlyIncome', operator: '>=' as const, value: '5000', score: 60 }] },
    ];
    const withBank = decideEligibility(
      facts({ product: scored, scoringModel: model, features: buildFeatures([], { netMonthlyIncome: 9000 }, []) }),
    );
    expect(withBank).toMatchObject({ eligible: true, score: 60, maxAmount: 2_000_000 });
    const withoutBank = decideEligibility(
      facts({ product: scored, scoringModel: model, features: buildFeatures([], null, []) }),
    );
    expect(withoutBank.reason).toMatch(/could not check your bank records/);
  });

  it('applies the loan cycle percentage of the cap', () => {
    const cycled = product({
      cycle: {
        enabled: true,
        metric: 'PAID_OFF_LOANS',
        lateSetsBack: false,
        cycles: [0, 2],
        grades: [{ label: 'All', minScore: 0, percents: [50, 100] }],
      },
    });
    expect(decideEligibility(facts({ product: cycled })).maxAmount).toBe(2_500_000);
  });
});
