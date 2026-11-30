import { buildTerms, sameCost } from './terms.js';

const product = {
  code: 'QA14',
  name: 'Quick Advance',
  durationDays: 30,
  installmentCount: 1,
  serviceFeeType: 'PERCENT',
  serviceFeeValue: '2',
  interestType: 'PERCENT_DAILY',
  interestValue: '0.1',
  interestBasis: 'SIMPLE',
  accrueInterestAfterMaturity: false,
  penaltyRules: [],
};
const vat = { name: 'VAT', ratePercent: '15', appliesToFee: true, appliesToInterest: true, appliesToPenalty: false };

describe('sameCost', () => {
  const agreed = buildTerms(product, 500_000, [vat], 'ETB');

  it('holds for the same price, whatever the product is now called', () => {
    expect(sameCost(agreed, buildTerms({ ...product, name: 'Quick Advance (renamed)', code: 'QA15' }, 500_000, [vat], 'ETB'))).toBe(true);
    // Stored and read back: key order is not price.
    expect(sameCost(JSON.parse(JSON.stringify(agreed)), agreed)).toBe(true);
  });

  it('fails when anything the borrower pays changes', () => {
    expect(sameCost(agreed, buildTerms({ ...product, serviceFeeValue: '3' }, 500_000, [vat], 'ETB'))).toBe(false);
    expect(sameCost(agreed, buildTerms({ ...product, durationDays: 14 }, 500_000, [vat], 'ETB'))).toBe(false);
    expect(sameCost(agreed, buildTerms(product, 500_000, [{ ...vat, ratePercent: '10' }], 'ETB'))).toBe(false);
    expect(sameCost(agreed, buildTerms(product, 400_000, [vat], 'ETB'))).toBe(false);
  });
});
