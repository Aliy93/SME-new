import type { DisbursementCallResult } from '#modules/lending/domain/core-banking-data.js';
import { Disbursements } from './disbursements.service.js';

const ATTEMPT = {
  id: 'a-1',
  loanId: 'l-1',
  requestId: 'r-1',
  creditAccount: '1000123456789',
  amount: 100_000,
  providerCode: 'NIB',
};
const LOAN = { id: 'l-1', loanNumber: 'LN-1', status: 'PENDING_DISBURSEMENT' };

function setup(result: Partial<DisbursementCallResult>) {
  const attempts = {
    latestPending: vi.fn(() => Promise.resolve(ATTEMPT)),
    claim: vi.fn(() => Promise.resolve(true)),
    markUnknown: vi.fn(() => Promise.resolve()),
  };
  const origination = {
    confirm: vi.fn(() => Promise.resolve({ installments: [{ number: 1, dueDay: 20_800 }] })),
    fail: vi.fn(() => Promise.resolve()),
  };
  const notifier = { notify: vi.fn(() => Promise.resolve()) };
  const answer: DisbursementCallResult = {
    outcome: 'UNKNOWN',
    reference: null,
    httpStatus: 200,
    responseBody: null,
    errorMessage: null,
    ...result,
  };
  const service = new Disbursements(
    attempts as never,
    { find: () => Promise.resolve(LOAN) } as never,
    { disburse: () => Promise.resolve(answer) } as never,
    notifier as never,
    { loan: () => Promise.resolve({ borrowerPhone: '251911000000' }) } as never,
    origination as never,
    { disbursementsEnabled: () => Promise.resolve(true), currency: () => Promise.resolve('ETB') } as never,
    { record: vi.fn(() => Promise.resolve()) } as never,
    {} as never,
  );
  return { service, attempts, origination, notifier };
}

describe('a payout’s outcome', () => {
  it('books the loan and texts the borrower when the bank confirmed it', async () => {
    const { service, origination, notifier } = setup({ outcome: 'SUCCEEDED', reference: 'FT26330ABCDE' });
    await expect(service.execute('l-1')).resolves.toBe('SUCCEEDED');
    expect(origination.confirm).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'LOAN_DISBURSED' }));
  });

  it('books nothing and texts nobody while it is unknown', async () => {
    const errorMessage = 'Core banking reported success without a transaction reference.';
    const { service, attempts, origination, notifier } = setup({ outcome: 'UNKNOWN', errorMessage });
    await expect(service.execute('l-1')).resolves.toBe('UNKNOWN');
    expect(attempts.markUnknown).toHaveBeenCalledWith('a-1', expect.objectContaining({ errorMessage }));
    expect(origination.confirm).not.toHaveBeenCalled();
    expect(origination.fail).not.toHaveBeenCalled();
    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it('cancels the loan when the bank refused it', async () => {
    const { service, attempts, origination, notifier } = setup({ outcome: 'FAILED' });
    await expect(service.execute('l-1')).resolves.toBe('FAILED');
    expect(origination.fail).toHaveBeenCalledTimes(1);
    expect(origination.confirm).not.toHaveBeenCalled();
    expect(attempts.markUnknown).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'DISBURSEMENT_FAILED' }));
  });
});
