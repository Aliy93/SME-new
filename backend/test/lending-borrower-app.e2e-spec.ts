import { randomUUID } from 'node:crypto';
import { formatDayEthiopic, isoToDay } from '#modules/lending/domain/business-date.js';
import {
  PAYMENT_INTENTS,
  type PaymentIntentRepository,
} from '#modules/lending/servicing/application/ports/payment-intent.repository.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// The borrower app through the API, the way the BFF drives it: the test
// sign-in hands a session back in the envelope, every later call presents
// it, and everything is scoped to the borrower in that session. Covers the
// products a borrower sees, eligibility and quote, an application that
// disburses at once (simulated core banking), the loan, a repayment, and the
// ledger staying balanced throughout.

const api = useApi();
const SESSION = 'x-lending-borrower-session';

let admin: ApiClient;
let approver: ApiClient;
let providerId = '';
let productId = '';
let session = '';
const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const ip = freshIp();

async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string }>(`/api/v1/approvals/${approvalId}/approve`, {
    comment: 'Checked',
  });
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  expect(reply.body.data.status).toBe('APPROVED');
}

/** A borrower call with the session the BFF would hold; keeps any renewal. */
async function borrower<T>(method: string, path: string, body?: unknown): Promise<ApiReply<T>> {
  const reply = await api.call<T>(method, path, {
    body,
    clientIp: ip,
    headers: session ? { [SESSION]: session } : {},
  });
  // A session issued or renewed by the call comes back in the envelope, as the BFF reads it.
  const issued = reply.body?.meta?.borrowerSession;
  if (issued) session = issued.token;
  return reply;
}

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');

  const code = unique('BA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  const provider = await admin.post<{ approvalId: string }>('/api/v1/lending/providers', {
    code,
    name: `Borrower App Lender ${code}`,
  });
  expect(provider.status, JSON.stringify(provider.body.error)).toBe(202);
  await approve(provider.body.data.approvalId);
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;

  const capital = await admin.post<{ approvalId: string }>('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '100000.00',
    reference: unique('CAP').replace(/[^\w.-]/g, ''),
  });
  await approve(capital.body.data.approvalId);

  const product = await admin.post<{ approvalId: string }>('/api/v1/lending/products', {
    providerId,
    code,
    name: `Quick loan ${code}`,
    description: 'Thirty days, one instalment.',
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
    requiresScoring: false,
  });
  // Saved as a draft at once; its activation is what a checker approves.
  expect(product.status, JSON.stringify(product.body.error)).toBe(201);
  const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  productId = products.body.data.find((p) => p.code === code)!.id;
  const activate = await admin.post<{ approvalId: string }>(`/api/v1/lending/products/${productId}/status`, {
    status: 'ACTIVE',
  });
  await approve(activate.body.data.approvalId);
});

describe('signing in', () => {
  it('shows the branding without a session', async () => {
    const reply = await borrower<{ name: string; testLoginEnabled: boolean; formats: Record<string, string | number> }>(
      'GET',
      '/api/v1/lending/app/branding',
    );
    expect(reply.status).toBe(200);
    expect(reply.body.data.testLoginEnabled).toBe(true);
    // The money format, which a borrower cannot read from the staff settings.
    expect(reply.body.data.formats).toMatchObject({ 'format.currencyCode': expect.any(String), 'format.decimals': expect.any(Number) });
  });

  it('refuses borrower routes without a session', async () => {
    const reply = await borrower('GET', '/api/v1/lending/app/me');
    expect(reply.status).toBe(401);
  });

  it('refuses a number that is not an Ethiopian mobile', async () => {
    const reply = await borrower('POST', '/api/v1/lending/app/auth/test-login', { phone: '12345' });
    expect(reply.status).toBe(400);
  });

  it('signs a new borrower in and hands the session back in the envelope', async () => {
    const reply = await borrower<{ isNew: boolean; isTest: boolean }>('POST', '/api/v1/lending/app/auth/test-login', {
      phone,
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ isNew: true, isTest: true });
    expect(session).not.toBe('');

    const me = await borrower<{ phoneNumber: string; isTest: boolean; openLoans: number }>(
      'GET',
      '/api/v1/lending/app/me',
    );
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ isTest: true, openLoans: 0 });
  });

  it('refuses a tampered session', async () => {
    const reply = await api.call('GET', '/api/v1/lending/app/me', {
      clientIp: ip,
      headers: { [SESSION]: `${session}x` },
    });
    expect(reply.status).toBe(401);
  });
});

describe('borrowing', () => {
  let loanId = '';
  let accountNumber = '';
  let smsLanguage = 'en';

  // Borrower SMS in Amharic for this flow, to see the Ethiopian dates; put back afterwards.
  beforeAll(async () => {
    const current = await admin.get<{ values: Record<string, unknown> }>('/api/v1/settings');
    const language = current.body.data?.values?.['notifications.language'];
    smsLanguage = typeof language === 'string' ? language : 'en';
    const set = await admin.patch('/api/v1/settings', { values: { 'notifications.language': 'am' } });
    expect(set.status, JSON.stringify(set.body.error)).toBe(200);
  });

  afterAll(async () => {
    await admin.patch('/api/v1/settings', { values: { 'notifications.language': smsLanguage } });
  });

  it('lists the product and the verified accounts', async () => {
    const products = await borrower<Array<{ id: string; minAmount: number; serviceFee: string }>>(
      'GET',
      '/api/v1/lending/app/products',
    );
    expect(products.status).toBe(200);
    expect(products.body.data.find((p) => p.id === productId)).toMatchObject({
      minAmount: 50_000,
      serviceFee: '2% one-off',
    });

    let accounts = await borrower<Array<{ accountNumber: string }>>('GET', '/api/v1/lending/app/accounts');
    if (accounts.body.data.length === 0) {
      expect((await borrower('POST', '/api/v1/lending/app/accounts/refresh')).status).toBe(200);
      accounts = await borrower('GET', '/api/v1/lending/app/accounts');
    }
    expect(accounts.body.data.length).toBeGreaterThan(0);
    accountNumber = accounts.body.data[0]!.accountNumber;
    await satisfyBankDocuments(borrower, admin);
  });

  it('has the borrower choose the account in use among several, and keeps the choice', async () => {
    type Account = { accountNumber: string; chosen: boolean };
    // The simulated bank lists two accounts for every number: none is in use until one is chosen.
    const listed = await borrower<Account[]>('GET', '/api/v1/lending/app/accounts');
    expect(listed.body.data.length).toBeGreaterThan(1);
    expect(listed.body.data.some((a) => a.chosen)).toBe(false);
    const home = await borrower<{ accounts: Account[] }>('GET', '/api/v1/lending/app/home');
    expect(home.body.data.accounts.some((a) => a.chosen)).toBe(false);

    expect(
      (await borrower('POST', '/api/v1/lending/app/accounts/chosen', { accountNumber: '9990000000001' })).status,
    ).toBe(404);

    // POST is what the app sends (proxies may drop PUT); PUT still works for open app copies.
    const first = listed.body.data[0]!.accountNumber;
    const byPut = await borrower<Account[]>('PUT', '/api/v1/lending/app/accounts/chosen', { accountNumber: first });
    expect(byPut.status, JSON.stringify(byPut.body.error)).toBe(200);
    expect(byPut.body.data.filter((a) => a.chosen).map((a) => a.accountNumber)).toEqual([first]);

    const target = listed.body.data[1]!.accountNumber;
    const chosen = await borrower<Account[]>('POST', '/api/v1/lending/app/accounts/chosen', {
      accountNumber: target,
    });
    expect(chosen.status, JSON.stringify(chosen.body.error)).toBe(200);
    expect(chosen.body.data.filter((a) => a.chosen).map((a) => a.accountNumber)).toEqual([target]);

    // Loading the accounts from the bank again keeps it; the application screen offers it.
    const refreshed = await borrower<{ accounts: Account[] }>('POST', '/api/v1/lending/app/accounts/refresh');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.accounts.find((a) => a.chosen)?.accountNumber).toBe(target);
    const eligibility = await borrower<{ accounts: Account[] }>(
      'GET',
      `/api/v1/lending/app/products/${productId}/eligibility`,
    );
    expect(eligibility.body.data.accounts.find((a) => a.chosen)?.accountNumber).toBe(target);

    // Staff see which account the borrower chose, and when.
    const found = await admin.get<Array<{ id: string; phoneNumber: string }>>(
      `/api/v1/lending/borrowers?q=${phone.slice(1)}`,
    );
    const id = found.body.data.find((b) => b.phoneNumber.endsWith(phone.slice(1)))!.id;
    const staffView = await admin.get<{ accounts: Array<Account & { chosenAt: string | null }> }>(
      `/api/v1/lending/borrowers/${id}`,
    );
    expect(staffView.body.data.accounts.find((a) => a.chosen)).toMatchObject({
      accountNumber: target,
      chosenAt: expect.any(String),
    });
    // Loans are paid into the account in use.
    accountNumber = target;
  });

  it('decides eligibility and quotes the loan', async () => {
    const eligibility = await borrower<{ eligible: boolean; maxAmount: number; documentsReady: boolean }>(
      'GET',
      `/api/v1/lending/app/products/${productId}/eligibility`,
    );
    expect(eligibility.status, JSON.stringify(eligibility.body.error)).toBe(200);
    expect(eligibility.body.data).toMatchObject({
      eligible: true,
      reasonCode: 'ELIGIBLE',
      reasonParams: {},
      product: { requiresReview: false },
      maxAmount: 2_000_000,
      documentsReady: true,
    });

    // Money in minor units, like every other response: ETB 10,000 is 1,000,000.
    const quote = await borrower<{ principal: number; fee: number; interest: number }>(
      'POST',
      `/api/v1/lending/app/products/${productId}/quote`,
      { amount: '10000' },
    );
    expect(quote.body.data).toMatchObject({ principal: 1_000_000, fee: 20_000, interest: 30_000 });
  });

  it('offers the product with its price as values and what ETB 1,000 would cost', async () => {
    const credit = await borrower<{
      offers: Array<{
        id: string;
        reasonCode: string;
        feeRule: unknown;
        interestRule: unknown;
        example: { amount: number; totalRepayable: number } | null;
      }>;
    }>('GET', `/api/v1/lending/app/providers/${providerId}/credit`);
    expect(credit.status, JSON.stringify(credit.body.error)).toBe(200);
    const offer = credit.body.data.offers.find((o) => o.id === productId)!;
    expect(offer).toMatchObject({
      reasonCode: 'ELIGIBLE',
      feeRule: { type: 'PERCENT', value: '2' },
      interestRule: { type: 'PERCENT_DAILY', value: '0.1', basis: 'SIMPLE' },
    });

    // The example is the quote for ETB 1,000, whatever taxes are active.
    const quote = await borrower<{ totalRepayable: number }>(
      'POST',
      `/api/v1/lending/app/products/${productId}/quote`,
      { amount: '1000' },
    );
    expect(offer.example).toEqual({ amount: 100_000, totalRepayable: quote.body.data.totalRepayable });
  });

  it('refuses an amount above the limit', async () => {
    const reply = await borrower('POST', '/api/v1/lending/app/applications', {
      productId,
      amount: '25000',
      accountNumber,
    });
    expect(reply.status).toBe(400);
  });

  it('disburses an application straight away', async () => {
    const reply = await borrower<{ status: string; loanId: string; disbursement: string }>(
      'POST',
      '/api/v1/lending/app/applications',
      { productId, amount: '10000', accountNumber },
    );
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ status: 'DISBURSED', disbursement: 'SUCCEEDED' });
    loanId = reply.body.data.loanId;

    const applications = await borrower<Array<{ status: string; loanId: string }>>(
      'GET',
      '/api/v1/lending/app/applications',
    );
    expect(applications.body.data[0]).toMatchObject({ loanId });
  });

  it('says why the same product is not offered again while that loan is open', async () => {
    const credit = await borrower<{
      offers: Array<{ id: string; eligible: boolean; reasonCode: string; reasonParams: Record<string, unknown> }>;
    }>('GET', `/api/v1/lending/app/providers/${providerId}/credit`);
    const offer = credit.body.data.offers.find((o) => o.id === productId)!;
    expect(offer).toMatchObject({ eligible: false, reasonCode: 'ALREADY_OPEN' });
    expect(offer.reasonParams.product).toMatch(/^Quick loan /);
  });

  it('texts the first due date in the Ethiopian calendar when SMS go out in Amharic', async () => {
    const detail = await borrower<{ loan: { nextInstallment: { dueDate: string } } }>(
      'GET',
      `/api/v1/lending/app/loans/${loanId}`,
    );
    const expected = formatDayEthiopic(isoToDay(detail.body.data.loan.nextInstallment.dueDate));
    // The SMS is sent after the disbursement commits: give it a moment.
    let body: string | undefined;
    for (let attempt = 0; attempt < 20 && !body; attempt++) {
      const logs = await admin.get<Array<{ entityId: string | null; body: string }>>(
        '/api/v1/lending/notifications/logs?template=LOAN_DISBURSED&pageSize=100',
      );
      body = logs.body.data?.find((l) => l.entityId === loanId)?.body;
      if (!body) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(body).toContain(expected);
    expect(expected).toMatch(/ዓ\.ም\.$/);
    // The account as the app shows it: a text can be read over a shoulder or forwarded.
    expect(body).toContain(`****${accountNumber.slice(-4)}`);
    expect(body).not.toContain(accountNumber);
  });

  it('shows the loan on the home screen and in detail', async () => {
    const home = await borrower<{ loans: Array<{ id: string; providerId: string }> }>(
      'GET',
      '/api/v1/lending/app/home',
    );
    expect(home.status, JSON.stringify(home.body.error)).toBe(200);
    expect(home.body.data.loans.find((l) => l.id === loanId)?.providerId).toBe(providerId);

    const detail = await borrower<{
      loan: {
        status: string;
        principal: number;
        outstanding: { principal: number; fee: number };
        nextInstallment: {
          number: number;
          amount: number;
          payToday: number;
          principal: number;
          principalDueBy: number;
          charges: number;
        };
      };
      repayments: unknown[];
      pendingPayment: unknown;
    }>('GET', `/api/v1/lending/app/loans/${loanId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.loan).toMatchObject({ status: 'ACTIVE', principal: 1_000_000 });
    expect(detail.body.data.loan.outstanding).toMatchObject({ principal: 1_000_000, fee: 20_000 });
    expect(detail.body.data.repayments).toEqual([]);
    expect(detail.body.data.pendingPayment).toBeNull();

    // One installment: the whole principal, plus the fee and thirty days of interest by the due date.
    const next = detail.body.data.loan.nextInstallment;
    expect(next).toMatchObject({ number: 1, principal: 1_000_000, principalDueBy: 1_000_000 });
    expect(next.amount).toBe(next.principalDueBy + next.charges);
    expect(next.payToday).toBeLessThan(next.amount);
    expect(next.payToday).toBeGreaterThanOrEqual(1_020_000);
  });

  it('picks up a wallet payment still waiting for the PIN, and refuses a second one', async () => {
    const staffView = await admin.get<{ borrower: { id: string } }>(`/api/v1/lending/loans/${loanId}`);
    const intents = api.app.get<PaymentIntentRepository>(PAYMENT_INTENTS, { strict: false });
    const intent = await intents.create({
      transactionId: randomUUID(),
      loanId,
      borrowerId: staffView.body.data.borrower.id,
      amount: 10_000,
      channel: 'SUPERAPP',
      status: 'PENDING',
      transactionTime: '20261124093000',
      collectionAccountNo: null,
    });
    try {
      const detail = await borrower<{ pendingPayment: { transactionId: string; amount: number; expiresAt: string } }>(
        'GET',
        `/api/v1/lending/app/loans/${loanId}`,
      );
      expect(detail.body.data.pendingPayment).toMatchObject({ transactionId: intent.transactionId, amount: 10_000 });
      expect(Date.parse(detail.body.data.pendingPayment.expiresAt)).toBeGreaterThan(Date.now());

      const second = await borrower('POST', `/api/v1/lending/app/loans/${loanId}/repay`, { amount: '100' });
      expect(second.status).toBe(409);

      // The server keeps the wait, so the app picks it up after the wallet rebuilt its page.
      const pending = await borrower<{ payment: Record<string, unknown> | null }>('GET', '/api/v1/lending/app/payments/pending');
      expect(pending.status, JSON.stringify(pending.body.error)).toBe(200);
      expect(pending.body.data.payment).toMatchObject({
        transactionId: intent.transactionId,
        loanId,
        amount: 10_000,
        currency: 'ETB',
        loanNumber: expect.stringMatching(/^LN-/),
        productName: expect.any(String),
        providerName: expect.any(String),
      });
    } finally {
      await intents.markFailed(intent.id, 'Ended by the e2e test.');
    }
    // Ended: nothing to pick up.
    const after = await borrower<{ payment: unknown }>('GET', '/api/v1/lending/app/payments/pending');
    expect(after.body.data.payment).toBeNull();
  });

  it('applies a test repayment fee first and records the receipt', async () => {
    const reply = await borrower<{ transactionId: string; status: string; receiptNo: string; expiresAt: string | null }>(
      'POST',
      `/api/v1/lending/app/loans/${loanId}/repay`,
      { amount: '300' },
    );
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.status).toBe('COMPLETED');
    // Nothing left to wait for.
    expect(reply.body.data.expiresAt).toBeNull();

    const payment = await borrower<{ status: string; receiptNo: string }>(
      'GET',
      `/api/v1/lending/app/payments/${reply.body.data.transactionId}`,
    );
    expect(payment.body.data).toMatchObject({ status: 'COMPLETED', receiptNo: reply.body.data.receiptNo });

    const detail = await borrower<{
      loan: { outstanding: { fee: number; principal: number } };
      repayments: Array<{ amount: number; fee: number; channel: string }>;
    }>('GET', `/api/v1/lending/app/loans/${loanId}`);
    expect(detail.body.data.repayments[0]).toMatchObject({ amount: 30_000, channel: 'TEST' });
    expect(detail.body.data.loan.outstanding.fee).toBe(0);
  });

  it('prints the loan statement and the repayment receipt as PDF for staff', async () => {
    // The file travels base64-encoded in the envelope; the BFF streams it to the browser.
    type Rendered = { filename: string; contentType: string; content: string };
    const isPdf = (file: Rendered) => Buffer.from(file.content, 'base64').subarray(0, 5).toString() === '%PDF-';

    const statement = await admin.get<Rendered>(`/api/v1/documents/lending-loans/${loanId}/pdf`);
    expect(statement.status, JSON.stringify(statement.body.error)).toBe(200);
    expect(statement.body.data).toMatchObject({ contentType: 'application/pdf' });
    expect(statement.body.data.filename).toMatch(/^loan-statement-.+\.pdf$/);
    expect(isPdf(statement.body.data)).toBe(true);

    const detail = await borrower<{ repayments: Array<{ id: string; receiptNo: string }> }>(
      'GET',
      `/api/v1/lending/app/loans/${loanId}`,
    );
    const paid = detail.body.data.repayments[0]!;
    const receipt = await admin.get<Rendered>(`/api/v1/documents/lending-repayments/${paid.id}/pdf`);
    expect(receipt.status, JSON.stringify(receipt.body.error)).toBe(200);
    expect(receipt.body.data.filename).toBe(`receipt-${paid.receiptNo}.pdf`);
    expect(isPdf(receipt.body.data)).toBe(true);
  });

  it('refuses another borrower’s loan as not found', async () => {
    const reply = await borrower('GET', '/api/v1/lending/app/loans/does-not-exist');
    expect(reply.status).toBe(404);
  });

  it('keeps the provider ledger balanced', async () => {
    const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
  });
});

describe('signing out', () => {
  const me = (token: string) =>
    api.call('GET', '/api/v1/lending/app/me', { clientIp: ip, headers: { [SESSION]: token } });
  const signIn = async () => {
    const reply = await api.call<{ isNew: boolean }>('POST', '/api/v1/lending/app/auth/test-login', {
      clientIp: ip,
      body: { phone },
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    return reply.body.meta!.borrowerSession!.token;
  };

  it('ends the session on the server at once, not only in the cookie', async () => {
    const ended = session;
    const other = await signIn();
    const reply = await borrower('POST', '/api/v1/lending/app/auth/logout');
    expect(reply.status).toBe(200);
    expect(reply.body.meta?.borrowerSession).toBeNull();
    expect((await me(ended)).status).toBe(401);
    // The same borrower on another device is still signed in.
    expect((await me(other)).status).toBe(200);
  });

  it('happens on every device when the borrower is blocked', async () => {
    const devices = [await signIn(), await signIn()];
    const found = await admin.get<Array<{ id: string; phoneNumber: string }>>(
      `/api/v1/lending/borrowers?q=${phone.slice(1)}`,
    );
    const id = found.body.data.find((b) => b.phoneNumber.endsWith(phone.slice(1)))!.id;
    const block = await admin.patch(`/api/v1/lending/borrowers/${id}/status`, {
      status: 'BLOCKED',
      reason: 'Reported stolen phone',
    });
    expect(block.status, JSON.stringify(block.body.error)).toBe(200);
    for (const token of devices) expect((await me(token)).status).toBe(401);
    // Unblocking does not bring the old sessions back.
    expect((await admin.patch(`/api/v1/lending/borrowers/${id}/status`, { status: 'ACTIVE' })).status).toBe(200);
    for (const token of devices) expect((await me(token)).status).toBe(401);
    expect((await me(await signIn())).status).toBe(200);
  });
});
