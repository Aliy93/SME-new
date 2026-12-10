import { Logger } from '@nestjs/common';
import { ApiError } from '#modules/lending/domain/errors.js';
import { buildTerms } from '#modules/lending/domain/terms.js';
import type { ChecklistItem } from '#modules/lending/borrowers/domain/document-checklist.js';
import type { ApplicationRecord } from './ports/application.repository.js';
import { WaitingApplications } from './waiting-applications.service.js';

const DAY = 86_400_000;
const NOW = new Date('2026-11-30T09:00:00Z');

const definition = {
  code: 'QA14',
  name: 'Quick Advance',
  minAmount: '500',
  maxAmount: '20000',
  durationDays: 30,
  installmentCount: 1,
  serviceFeeType: 'PERCENT',
  serviceFeeValue: '2',
  interestType: 'PERCENT_DAILY',
  interestValue: '0.1',
  interestBasis: 'SIMPLE',
  accrueInterestAfterMaturity: false,
  penaltyRules: [],
  documentTypeIds: [] as string[],
  requiresReview: false,
};

const termsFor = (def: typeof definition, principal: number) => buildTerms(def, principal, [], 'ETB');

function item(satisfied: boolean, pending = false): ChecklistItem {
  const version = {
    id: 'v1',
    version: 1,
    status: satisfied ? 'APPROVED' : 'PENDING',
    fileName: null,
    sizeBytes: null,
    sha256: null,
    value: 'LIC-1',
    expiresOn: null,
    submittedAt: NOW.toISOString(),
    reviewedByName: satisfied ? 'Reviewer' : null,
    reviewedAt: satisfied ? NOW.toISOString() : null,
    reviewNote: null,
  };
  return {
    type: {
      id: 'type-1',
      scope: 'PRODUCT',
      providerId: 'prov-1',
      providerName: 'Lender',
      name: 'Licence number',
      description: '',
      kind: 'TEXT',
      requiresExpiry: false,
      askAboveAmount: null,
    },
    status: satisfied ? 'APPROVED' : 'PENDING',
    satisfied,
    approved: satisfied ? version : null,
    pending: pending ? version : null,
    rejected: null,
  };
}

function setup(options: {
  ageDays?: number;
  checklist?: ChecklistItem[];
  requiresReview?: boolean;
  eligibility?: { eligible: boolean; reason?: string; reasonCode?: string; maxAmount?: number; minAmount?: number };
  accounts?: string[];
  activeTerms?: { id: string } | null;
  accepted?: boolean;
  /** The price the borrower agreed to; the product's own price when left out. */
  agreedServiceFee?: string;
  createLoan?: () => Promise<{ loan: { id: string } }>;
  /** What would stop the loan being made: the provider not lending, or its fund short. */
  lendingProblem?: { code: string; message: string; available?: number } | null;
} = {}) {
  const def = { ...definition, requiresReview: options.requiresReview ?? false };
  const agreed = termsFor({ ...def, serviceFeeValue: options.agreedServiceFee ?? def.serviceFeeValue }, 500_000);
  const application: ApplicationRecord = {
    id: 'app-1',
    applicationNo: 'AP-000001',
    borrowerId: 'bor-1',
    providerId: 'prov-1',
    productId: 'prod-1',
    requestedAmount: 500_000,
    approvedAmount: null,
    score: null,
    eligibleAmount: 1_000_000,
    disbursementAccount: '1000123',
    status: 'AWAITING_DOCUMENTS',
    reviewNote: null,
    reviewedById: null,
    reviewedByName: null,
    reviewedAt: null,
    loanId: null,
    documentSnapshot: '[]',
    agreedTerms: JSON.stringify(agreed),
    createdAt: new Date(NOW.getTime() - (options.ageDays ?? 1) * DAY),
  };
  const applications = {
    find: vi.fn(() => Promise.resolve(application)),
    waiting: vi.fn(() => Promise.resolve([application])),
    moveOn: vi.fn(() => Promise.resolve(true)),
    lapse: vi.fn(() => Promise.resolve(true)),
    hasAcceptedTerms: vi.fn(() => Promise.resolve(options.accepted ?? true)),
  };
  const product = { id: 'prod-1', providerId: 'prov-1', definition: () => def };
  const notifier = { notify: vi.fn(() => Promise.resolve('SENT')) };
  const staffAlerts = { send: vi.fn(() => Promise.resolve(1)) };
  const origination = {
    termsFor: vi.fn((_p: unknown, principal: number) => Promise.resolve(termsFor(def, principal))),
    createFromApplication: vi.fn(options.createLoan ?? (() => Promise.resolve({ loan: { id: 'loan-1' } }))),
    lendingProblem: vi.fn(() => Promise.resolve(options.lendingProblem ?? null)),
  };
  const disbursements = { execute: vi.fn(() => Promise.resolve('SUCCEEDED')) };
  const banking = {
    prepareForProduct: vi.fn(() => Promise.resolve()),
    accounts: vi.fn(() => Promise.resolve((options.accounts ?? ['1000123']).map((accountNumber) => ({ accountNumber })))),
  };
  const documents = { productChecklist: vi.fn(() => Promise.resolve(options.checklist ?? [item(true)])) };
  const eligibility = {
    evaluate: vi.fn(() =>
      Promise.resolve({
        eligible: true,
        reason: 'You are eligible.',
        reasonCode: 'ELIGIBLE',
        minAmount: 50_000,
        maxAmount: 1_000_000,
        ...options.eligibility,
      }),
    ),
  };
  const audit = { recordOnCommit: vi.fn() };
  const service = new WaitingApplications(
    applications as never,
    { findById: () => Promise.resolve(product) } as never,
    { active: () => Promise.resolve(options.activeTerms ?? null) } as never,
    { acquire: () => Promise.resolve() },
    notifier as never,
    staffAlerts,
    { run: (fn: () => Promise<unknown>) => fn() } as never,
    { subscribe: () => () => undefined } as never,
    eligibility as never,
    origination as never,
    disbursements as never,
    { find: () => Promise.resolve({ id: 'bor-1', phoneNumber: '251911000001', status: 'ACTIVE', isNpl: false }) } as never,
    banking as never,
    documents as never,
    {
      applicationWaitDays: () => Promise.resolve(7),
      currency: () => Promise.resolve('ETB'),
    } as never,
    audit as never,
  );
  return { service, application, product, applications, notifier, staffAlerts, origination, disbursements, banking, eligibility, audit };
}

describe('an application waiting for documents', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('keeps waiting, without asking the bank, while a document is still being checked', async () => {
    const { service, application, banking, applications } = setup({ checklist: [item(false, true)] });
    expect(await service.moveOn(application, NOW)).toBe('WAITING');
    expect(banking.prepareForProduct).not.toHaveBeenCalled();
    expect(applications.moveOn).not.toHaveBeenCalled();
  });

  it('becomes a loan and is paid out once an instant product’s documents are approved', async () => {
    const { service, application, applications, origination, disbursements, notifier } = setup();
    expect(await service.moveOn(application, NOW)).toBe('LOAN');
    expect(applications.moveOn).toHaveBeenCalledWith('app-1', expect.stringContaining('"documentId":"v1"'));
    expect(origination.createFromApplication).toHaveBeenCalledWith('app-1', 500_000, expect.objectContaining({ type: 'SYSTEM' }));
    expect(disbursements.execute).toHaveBeenCalledWith('loan-1', expect.anything());
    // The payout tells the borrower; nothing else is sent.
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('goes to a loan officer, and says so, when the product is reviewed', async () => {
    const { service, application, origination, notifier, staffAlerts } = setup({ requiresReview: true });
    expect(await service.moveOn(application, NOW)).toBe('SUBMITTED');
    expect(origination.createFromApplication).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'APPLICATION_IN_REVIEW', vars: { applicationNo: 'AP-000001' } }),
    );
    // The loan officers are e-mailed that it waits for them.
    expect(staffAlerts.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'APPLICATION_TO_REVIEW',
        vars: expect.objectContaining({ applicationNo: 'AP-000001' }),
        about: expect.objectContaining({ entity: 'LoanApplication', entityId: 'app-1' }),
        link: '/admin/applications/app-1',
      }),
    );
  });

  it('lapses after the set number of days, and tells the borrower why', async () => {
    const { service, application, applications, notifier } = setup({ ageDays: 8, checklist: [item(false, true)] });
    expect(await service.moveOn(application, NOW)).toBe('LAPSED');
    expect(applications.lapse).toHaveBeenCalledWith('app-1', 'Your documents were not approved within 7 days.');
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'APPLICATION_LAPSED',
        vars: { applicationNo: 'AP-000001', reason: 'Your documents were not approved within 7 days.' },
        varsAm: { reason: expect.stringContaining('7') },
      }),
    );
  });

  it.each([
    ['the price changed', { agreedServiceFee: '1' }, 'The cost of this loan changed.'],
    ['the borrower’s limit fell below the amount', { eligibility: { eligible: true, maxAmount: 300_000 } }, /up to ETB 3,000\.00/],
    ['the account can no longer be paid', { accounts: ['2000999'] }, 'The account you chose can no longer receive the money.'],
    ['the lender’s terms changed', { activeTerms: { id: 'terms-2' }, accepted: false }, 'The lender’s terms and conditions changed.'],
    [
      'the borrower no longer qualifies',
      { eligibility: { eligible: false, reasonCode: 'SCORE_TOO_LOW', reason: 'Your credit score does not qualify for this product yet.' } },
      'Your credit score does not qualify for this product yet.',
    ],
  ] as const)('closes instead of paying out when %s', async (_case, change, reason) => {
    const { service, application, applications, origination, notifier } = setup(change as never);
    expect(await service.moveOn(application, NOW)).toBe('LAPSED');
    expect(applications.moveOn).not.toHaveBeenCalled();
    expect(origination.createFromApplication).not.toHaveBeenCalled();
    expect(applications.lapse).toHaveBeenCalledWith('app-1', expect.stringMatching(typeof reason === 'string' ? escape(reason) : reason));
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'APPLICATION_LAPSED' }));
  });

  it('keeps waiting while the bank is being read, rather than closing', async () => {
    const { service, application, applications } = setup({
      eligibility: { eligible: false, reasonCode: 'BANK_CHECKING', reason: 'We are checking your bank records.' },
    });
    expect(await service.moveOn(application, NOW)).toBe('WAITING');
    expect(applications.lapse).not.toHaveBeenCalled();
  });

  it('keeps waiting when the provider’s fund cannot cover it yet', async () => {
    const { service, application } = setup({
      createLoan: () => Promise.reject(new ApiError(409, 'The provider does not have enough available funds for this loan right now.')),
    });
    expect(await service.moveOn(application, NOW)).toBe('WAITING');
  });

  it.each([true, false])('keeps waiting while nothing is sent to core banking (reviewed: %s)', async (requiresReview) => {
    const { service, application, product, eligibility, applications, origination, disbursements } = setup({
      requiresReview,
      eligibility: { eligible: false, reasonCode: 'DISBURSEMENTS_PAUSED', reason: 'Loans are paused at the moment. Please try again later.' },
    });
    expect(await service.moveOn(application, NOW)).toBe('WAITING');
    expect(applications.moveOn).not.toHaveBeenCalled();
    expect(applications.lapse).not.toHaveBeenCalled();
    expect(origination.createFromApplication).not.toHaveBeenCalled();
    expect(disbursements.execute).not.toHaveBeenCalled();
    // And the staff page says what holds it.
    expect(
      await service.holdUp(application, product as never, (await eligibility.evaluate()) as never, NOW),
    ).toMatchObject({ code: 'DISBURSEMENTS_PAUSED' });
  });

  it('does nothing to an application that moved on another way meanwhile', async () => {
    const { service, application, applications } = setup();
    applications.find.mockResolvedValueOnce({ ...application, status: 'CANCELLED' });
    expect(await service.moveOn(application, NOW)).toBe('GONE');
    expect(applications.moveOn).not.toHaveBeenCalled();
  });

  it('counts what a maintenance pass moved on and lapsed', async () => {
    const { service } = setup();
    expect(await service.sweep(NOW)).toEqual({ movedOn: 1, lapsed: 0 });
  });
});

describe('what holds an application whose documents are all approved', () => {
  const eligible = (change: Record<string, unknown> = {}) =>
    ({ eligible: true, reason: 'You are eligible.', reasonCode: 'ELIGIBLE', minAmount: 50_000, maxAmount: 1_000_000, ...change }) as never;

  /** The hold, and that finding it changed nothing. */
  async function holdOf(options: Parameters<typeof setup>[0], eligibility = eligible(), now = NOW) {
    const s = setup(options);
    const hold = await s.service.holdUp(s.application, s.product as never, eligibility, now);
    expect(s.applications.lapse).not.toHaveBeenCalled();
    expect(s.applications.moveOn).not.toHaveBeenCalled();
    expect(s.origination.createFromApplication).not.toHaveBeenCalled();
    expect(s.notifier.notify).not.toHaveBeenCalled();
    return { hold, ...s };
  }

  it('is nothing when the next look would make the loan', async () => {
    expect((await holdOf({})).hold).toBeNull();
  });

  it('is the lender’s fund when it cannot cover the amount, with what it can lend', async () => {
    const { hold } = await holdOf({
      lendingProblem: { code: 'NOT_ENOUGH_FUNDS', message: 'The provider does not have enough available funds for this loan right now.', available: 120_000 },
    });
    expect(hold).toEqual({
      code: 'NOT_ENOUGH_FUNDS',
      reason: 'The provider does not have enough available funds for this loan right now.',
      available: 120_000,
    });
  });

  it('is the lender when it is not lending', async () => {
    const { hold, origination } = await holdOf({
      lendingProblem: { code: 'PROVIDER_NOT_LENDING', message: 'The provider is not currently lending.' },
    });
    expect(hold).toEqual({ code: 'PROVIDER_NOT_LENDING', reason: 'The provider is not currently lending.' });
    expect(origination.lendingProblem).toHaveBeenCalledWith('prov-1', 500_000);
  });

  it('is the bank while it is being read, in eligibility’s words', async () => {
    const { hold } = await holdOf({}, eligible({ eligible: false, reasonCode: 'BANK_CHECKING', reason: 'We are checking your bank records.' }));
    expect(hold).toEqual({ code: 'BANK_CHECKING', reason: 'We are checking your bank records.' });
  });

  it('says it will close, and why, when something the borrower agreed to changed', async () => {
    const { hold } = await holdOf({ agreedServiceFee: '1' });
    expect(hold).toEqual({ code: 'CLOSES', reason: 'The cost of this loan changed.' });
  });

  it('says it will close once it has waited too long', async () => {
    const { hold } = await holdOf({ ageDays: 8 });
    expect(hold).toEqual({ code: 'CLOSES', reason: 'Your documents were not approved within 7 days.' });
  });

  it('is nothing for a reviewed product: a loan officer approves it on the money there is then', async () => {
    const { hold, origination } = await holdOf({
      requiresReview: true,
      lendingProblem: { code: 'NOT_ENOUGH_FUNDS', message: 'short', available: 0 },
    });
    expect(hold).toBeNull();
    expect(origination.lendingProblem).not.toHaveBeenCalled();
  });

  it('uses the eligibility it is given rather than working it out again', async () => {
    const { eligibility } = await holdOf({});
    expect(eligibility.evaluate).not.toHaveBeenCalled();
  });
});

/** A plain sentence as a pattern that matches it exactly. */
function escape(text: string): RegExp {
  return new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
}
