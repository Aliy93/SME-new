import type { DisbursementCallResult } from '#modules/lending/domain/core-banking-data.js';
import { Disbursements } from './disbursements.service.js';

const ATTEMPT = {
  id: 'a-1',
  loanId: 'l-1',
  requestId: 'r-1',
  creditAccount: '1000123456789',
  amount: 100_000,
  providerCode: 'NIB',
  status: 'SENT',
  cbsReference: null,
  errorMessage: null,
};
const LOAN = { id: 'l-1', loanNumber: 'LN-1', status: 'PENDING_DISBURSEMENT', installments: [] };

function setup(result: Partial<DisbursementCallResult>, options: { bookUnconfirmed?: boolean } = {}) {
  const attempts = {
    latestPending: vi.fn(() => Promise.resolve(ATTEMPT)),
    claim: vi.fn(() => Promise.resolve(true)),
    markUnknown: vi.fn(() => Promise.resolve()),
    find: vi.fn(() => Promise.resolve({ ...ATTEMPT, status: 'UNCONFIRMED', errorMessage: 'Core banking responded 503.' })),
    staleSent: vi.fn(() => Promise.resolve([ATTEMPT])),
    staleSentToUnknown: vi.fn(() => Promise.resolve(1)),
    queuedLoanIds: vi.fn(() => Promise.resolve([])),
  };
  const origination = {
    confirm: vi.fn(() => Promise.resolve({ installments: [{ number: 1, dueDay: 20_800 }] })),
    bookUnconfirmed: vi.fn(() => Promise.resolve({ installments: [{ number: 1, dueDay: 20_800 }] })),
    fail: vi.fn(() => Promise.resolve()),
    confirmBookedPayout: vi.fn(() => Promise.resolve({ loan: LOAN })),
    reverseUnconfirmedPayout: vi.fn(() => Promise.resolve({ loan: { ...LOAN, status: 'REVERSED' } })),
  };
  const notifier = { notify: vi.fn(() => Promise.resolve()) };
  const staffAlerts = { send: vi.fn(() => Promise.resolve(1)) };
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
    {
      loan: () =>
        Promise.resolve({
          id: 'l-1',
          loanNumber: 'LN-1',
          providerId: 'p-1',
          borrowerId: 'b-1',
          borrowerName: 'Abebe Kebede',
          borrowerPhone: '251911000000',
        }),
    } as never,
    staffAlerts,
    origination as never,
    {
      disbursementsEnabled: () => Promise.resolve(true),
      bookUnconfirmedPayouts: () => Promise.resolve(options.bookUnconfirmed ?? true),
      currency: () => Promise.resolve('ETB'),
    } as never,
    { record: vi.fn(() => Promise.resolve()) } as never,
    {} as never,
  );
  return { service, attempts, origination, notifier, staffAlerts };
}

describe('a payout’s outcome', () => {
  it('books the loan and texts the borrower when the bank confirmed it', async () => {
    const { service, origination, notifier, staffAlerts } = setup({ outcome: 'SUCCEEDED', reference: 'FT26330ABCDE' });
    await expect(service.execute('l-1')).resolves.toBe('SUCCEEDED');
    expect(origination.confirm).toHaveBeenCalledTimes(1);
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'LOAN_DISBURSED' }));
    // Nothing waits for staff.
    expect(staffAlerts.send).not.toHaveBeenCalled();
  });

  it.each([
    ['sent', { outcome: 'SUCCEEDED' as const, reference: 'FT26330ABCDE' }, 'LOAN_DISBURSED'],
    ['being checked', { outcome: 'UNKNOWN' as const, httpStatus: 503 }, 'DISBURSEMENT_UNCONFIRMED'],
    ['not sent', { outcome: 'FAILED' as const, sent: false, errorMessage: 'ECONNREFUSED' }, 'DISBURSEMENT_FAILED'],
  ])('texts only the last four digits of the account when the payout is %s', async (_label, answer, template) => {
    const { service, notifier, staffAlerts } = setup(answer);
    await service.execute('l-1');
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ template, vars: expect.objectContaining({ account: '****6789' }) }),
    );
    expect(JSON.stringify(notifier.notify.mock.calls)).not.toContain(ATTEMPT.creditAccount);
    // Staff reconciling the payout need the whole number: their e-mail keeps it.
    if (staffAlerts.send.mock.calls.length > 0) {
      expect(staffAlerts.send).toHaveBeenCalledWith(
        expect.objectContaining({ vars: expect.objectContaining({ account: ATTEMPT.creditAccount }) }),
      );
    }
  });

  it.each([
    ['the bank refused it', { outcome: 'FAILED' as const, httpStatus: 422, errorMessage: 'Core banking refused the payout.' }],
    ['the bank gave no clear answer', { outcome: 'UNKNOWN' as const, httpStatus: 503, errorMessage: 'Core banking responded 503.' }],
  ])('books the loan until reconciliation when %s: the money may have arrived', async (_label, answer) => {
    const { service, attempts, origination, notifier, staffAlerts } = setup(answer);
    await expect(service.execute('l-1')).resolves.toBe('UNCONFIRMED');
    // The staff who reconcile payouts are e-mailed, for the loan's provider and borrower.
    expect(staffAlerts.send).toHaveBeenCalledWith(
      expect.objectContaining({
        template: 'PAYOUT_UNCONFIRMED',
        vars: expect.objectContaining({ loanNumber: 'LN-1', bankSaid: answer.errorMessage, borrower: 'Abebe Kebede' }),
        about: { entity: 'Loan', entityId: 'l-1', providerId: 'p-1', borrowerId: 'b-1' },
        link: '/admin/disbursements?status=UNCONFIRMED',
      }),
    );
    expect(origination.bookUnconfirmed).toHaveBeenCalledWith(
      'a-1',
      expect.objectContaining({ errorMessage: answer.errorMessage }),
      expect.anything(),
    );
    expect(origination.fail).not.toHaveBeenCalled();
    expect(attempts.markUnknown).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'DISBURSEMENT_UNCONFIRMED', vars: expect.objectContaining({ loanNumber: 'LN-1' }) }),
    );
  });

  it('cancels the loan when the request provably never left: no money can have moved', async () => {
    const { service, origination, notifier } = setup({ outcome: 'FAILED', sent: false, errorMessage: 'ECONNREFUSED' });
    await expect(service.execute('l-1')).resolves.toBe('FAILED');
    expect(origination.fail).toHaveBeenCalledTimes(1);
    expect(origination.bookUnconfirmed).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'DISBURSEMENT_FAILED' }));
  });

  it('leaves the attempt for an operator when even booking fails', async () => {
    const { service, attempts, origination, notifier, staffAlerts } = setup({ outcome: 'UNKNOWN' });
    origination.bookUnconfirmed.mockRejectedValueOnce(new Error('deadlock'));
    await expect(service.execute('l-1')).resolves.toBe('UNKNOWN');
    expect(attempts.markUnknown).toHaveBeenCalledWith('a-1', expect.objectContaining({ errorMessage: expect.stringContaining('could not be booked') }));
    expect(notifier.notify).not.toHaveBeenCalled();
    expect(staffAlerts.send).toHaveBeenCalledTimes(1);
    expect(staffAlerts.send).toHaveBeenCalledWith(
      expect.objectContaining({ template: 'PAYOUT_UNKNOWN', link: '/admin/disbursements?status=UNKNOWN' }),
    );
  });

  describe('with booking switched off (Settings)', () => {
    it('books nothing and texts nobody while it is unknown', async () => {
      const errorMessage = 'Core banking reported success without a transaction reference.';
      const { service, attempts, origination, notifier } = setup({ outcome: 'UNKNOWN', errorMessage }, { bookUnconfirmed: false });
      await expect(service.execute('l-1')).resolves.toBe('UNKNOWN');
      expect(attempts.markUnknown).toHaveBeenCalledWith('a-1', expect.objectContaining({ errorMessage }));
      expect(origination.bookUnconfirmed).not.toHaveBeenCalled();
      expect(origination.fail).not.toHaveBeenCalled();
      expect(notifier.notify).not.toHaveBeenCalled();
    });

    it('cancels the loan when the bank refused it', async () => {
      const { service, attempts, origination, notifier } = setup({ outcome: 'FAILED' }, { bookUnconfirmed: false });
      await expect(service.execute('l-1')).resolves.toBe('FAILED');
      expect(origination.fail).toHaveBeenCalledTimes(1);
      expect(origination.confirm).not.toHaveBeenCalled();
      expect(attempts.markUnknown).not.toHaveBeenCalled();
      expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'DISBURSEMENT_FAILED' }));
    });
  });
});

describe('a payout interrupted mid-call', () => {
  it('books the loan until reconciliation', async () => {
    const { service, attempts, origination } = setup({});
    const run = await service.processQueue();
    expect(run).toMatchObject({ bookedUnconfirmed: 1, markedUnknown: 0 });
    expect(origination.bookUnconfirmed).toHaveBeenCalledWith(
      'a-1',
      expect.objectContaining({ errorMessage: expect.stringContaining('interrupted') }),
      expect.anything(),
    );
    expect(attempts.staleSentToUnknown).not.toHaveBeenCalled();
  });

  it('waits for an operator when booking is switched off', async () => {
    const { service, origination } = setup({}, { bookUnconfirmed: false });
    expect(await service.processQueue()).toMatchObject({ bookedUnconfirmed: 0, markedUnknown: 1 });
    expect(origination.bookUnconfirmed).not.toHaveBeenCalled();
  });
});

describe('reconciling a payout the loan was booked on', () => {
  const actor = { id: 'u-1', name: 'checker', type: 'ADMIN' as const };

  it('confirms it with the bank reference and tells the borrower the money arrived', async () => {
    const { service, origination, notifier } = setup({});
    await service.resolve('a-1', 'CONFIRM', { reference: 'FT26335XYZ', note: 'On the statement of 1 Dec' }, actor);
    expect(origination.confirmBookedPayout).toHaveBeenCalledWith(
      'a-1',
      { reference: 'FT26335XYZ', note: 'On the statement of 1 Dec' },
      actor,
    );
    expect(origination.confirm).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'LOAN_DISBURSED' }));
  });

  it('wants the reference that proves the transfer', async () => {
    const { service } = setup({});
    await expect(service.resolve('a-1', 'CONFIRM', { note: 'Seen' }, actor as never)).rejects.toMatchObject({ status: 400 });
  });

  it('reverses the loan when the money did not arrive, and tells the borrower nothing is owed', async () => {
    const { service, origination, notifier } = setup({});
    await service.resolve('a-1', 'FAIL', { note: 'Not on the statement' }, actor);
    expect(origination.reverseUnconfirmedPayout).toHaveBeenCalledWith('a-1', { note: 'Not on the statement' }, actor);
    expect(origination.fail).not.toHaveBeenCalled();
    expect(notifier.notify).toHaveBeenCalledWith(expect.objectContaining({ template: 'DISBURSEMENT_FAILED' }));
  });
});
