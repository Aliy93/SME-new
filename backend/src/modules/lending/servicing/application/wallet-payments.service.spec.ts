import { WalletPayments } from './wallet-payments.service.js';

function setup(options: { payoff: number; staffRepaymentPending?: boolean; inFlight?: boolean }) {
  const book = { repay: vi.fn(() => Promise.resolve({ repayment: { receiptNo: 'RC-000001' } })) };
  const approvals = {
    pendingOf: vi.fn(() => Promise.resolve(new Map(options.staffRepaymentPending ? [['loan-1', 'apr-1']] : []))),
  };
  const intents = {
    inFlight: () => Promise.resolve(options.inFlight ?? false),
    pendingFor: () =>
      Promise.resolve(options.inFlight ? { transactionId: 't-1', amount: 25_000, createdAt: new Date() } : null),
    create: vi.fn(() => Promise.resolve({ id: 'intent-1', createdAt: new Date() })),
  };
  const payments = new WalletPayments(
    { payoutUnconfirmed: () => Promise.resolve(false), find: () => Promise.resolve(null) } as never,
    intents as never,
    {} as never,
    { timestamp: () => '2026-12-09 10:00:00' } as never,
    {} as never,
    {} as never,
    { acquire: () => Promise.resolve() },
    { loan: () => Promise.resolve(null) } as never,
    { run: (fn: () => Promise<unknown>) => fn() } as never,
    book as never,
    {} as never,
    { pendingPaymentTimeoutMinutes: () => Promise.resolve(2), currency: () => Promise.resolve('ETB') } as never,
    {} as never,
    approvals as never,
  );
  vi.spyOn(payments, 'payoffQuote').mockResolvedValue({
    loan: { borrowerId: 'b-1', providerId: 'p-1' },
    state: {},
    payoff: options.payoff,
  } as never);
  const pay = (amount: number) =>
    payments.start({
      borrower: { id: 'b-1', phoneNumber: '251911000010' },
      superAppToken: '',
      isTest: true,
      loanId: 'loan-1',
      amount,
    });
  return { payments, pay, book, approvals };
}

describe('a wallet repayment', () => {
  it('is at least 1.00 and at most what the loan owes', async () => {
    const { pay, book } = setup({ payoff: 5_000 });
    await expect(pay(99)).rejects.toThrow('The minimum repayment is ETB 1.00.');
    await expect(pay(5_001)).rejects.toThrow('The most you can pay today is ETB 50.00.');
    expect(book.repay).not.toHaveBeenCalled();
    await expect(pay(5_000)).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('pays off a loan that owes less than 1.00', async () => {
    const { pay } = setup({ payoff: 40 });
    await expect(pay(39)).rejects.toThrow('The minimum repayment is ETB 0.40.');
    await expect(pay(100)).rejects.toThrow('The most you can pay today is ETB 0.40.');
    await expect(pay(40)).resolves.toMatchObject({ status: 'COMPLETED' });
  });

  it('is refused while a repayment staff recorded waits for approval', async () => {
    const { pay, book, approvals } = setup({ payoff: 5_000, staffRepaymentPending: true });
    await expect(pay(1_000)).rejects.toThrow(/being recorded on this loan/);
    expect(book.repay).not.toHaveBeenCalled();
    // Only a repayment: a write-off or a refund waiting on the loan stops nothing.
    expect(approvals.pendingOf).toHaveBeenCalledWith('Loan', ['loan-1'], 'lending.repayments.manual');
  });

  it('stops staff recording one while it waits for its PIN', async () => {
    await expect(setup({ payoff: 5_000, inFlight: true }).payments.assertNoneWaiting('loan-1')).rejects.toThrow(/250\.00/);
    await expect(setup({ payoff: 5_000 }).payments.assertNoneWaiting('loan-1')).resolves.toBeUndefined();
  });
});
