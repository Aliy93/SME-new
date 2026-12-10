import { createServer, type Server } from 'node:http';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { configureBusinessCalendar, dayFromInstant, dayToIso, today } from '#modules/lending/domain/business-date.js';
import { buildSignature } from '#modules/lending/kernel/infrastructure/http-payment-gateway.adapter.js';
import { SYSTEM_ACTOR } from '#modules/lending/kernel/application/actor.js';
import { LoanBook } from '#modules/lending/servicing/application/loan-book.service.js';
import { WalletPayments } from '#modules/lending/servicing/application/wallet-payments.service.js';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// Money coming in, and a payout coming back, against a stand-in for the super
// app and its payment gateway: confirmations that arrive late, twice, with
// another amount or not at all; receipts recorded by hand for the same money;
// payments dated before the day they are recorded; a payout the bank returned.
// The loan's balances and the provider's ledger agree throughout.

const gateway = vi.hoisted(() => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const settings = {
    port,
    key: 'e2e-gateway-key-0123456789',
    accountNo: '1000000000001',
    companyName: 'NIB',
    callbackUrl: 'http://localhost/api/payment-callback',
  };
  // Read when the configuration module loads, before the app starts.
  process.env.TOKEN_VALIDATION_API_URL = `http://127.0.0.1:${port}/validate`;
  process.env.PAYMENT_URL = `http://127.0.0.1:${port}/pay`;
  process.env.PAYMENT_KEY = settings.key;
  process.env.ACCOUNT_NO = settings.accountNo;
  process.env.COMPANY_NAME = settings.companyName;
  process.env.CALLBACK_URL = settings.callbackUrl;
  process.env.PAYMENT_CALLBACK_STRICT = 'true';
  return settings;
});

const api = useApi();
const SESSION = 'x-lending-borrower-session';
const TOKEN = `super-app-token-${unique()}`;
const phone = `2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const ip = freshIp();
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');
let ftCounter = Math.floor(Math.random() * 1e6);
/** A bank reference no other run has used: FT, five digits, five characters. */
const ft = () => {
  const n = (ftCounter += 1).toString(36).toUpperCase().padStart(5, '0').slice(-5);
  return `FT${String(10_000 + Math.floor(Math.random() * 89_999))}${n}`;
};

/** Interest every day, no review: disbursed as soon as it is applied for. */
const PRODUCT = {
  description: 'Interest every day, no review.',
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
  requiresReview: false,
  allowConcurrentLoans: true,
  documentTypeIds: [],
};

let server: Server;
let admin: ApiClient;
let approver: ApiClient;
let prisma: PrismaService;
let session = '';
let providerId = '';
let productId = '';
let secondProductId = '';
let accountNumber = '';
let loanId = '';

/** Days before the real today the test lives on, so no other file's loans are touched. */
const REAL_TODAY = dayFromInstant(new Date());
const goTo = (daysAgo: number) => {
  configureBusinessCalendar({ offsetMinutes: 180, dateOverride: dayToIso(REAL_TODAY - daysAgo) });
};
const dayAgo = (daysAgo: number) => dayToIso(REAL_TODAY - daysAgo);

async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string; error?: unknown }>(`/api/v1/approvals/${approvalId}/approve`, {
    comment: 'Checked',
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  expect(reply.body.data.status, JSON.stringify(reply.body.data)).toBe('APPROVED');
}

async function makeAndCheck(path: string, body: unknown) {
  const reply = await admin.post<{ approvalId: string }>(path, body);
  // A product is saved as a draft at once; its activation is what a checker approves.
  if (path === '/api/v1/lending/products') {
    expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(201);
    return;
  }
  expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(202);
  await approve(reply.body.data.approvalId);
}

async function borrower<T>(method: string, path: string, body?: unknown): Promise<ApiReply<T>> {
  const reply = await api.call<T>(method, `/api/v1/lending/app${path}`, {
    body,
    clientIp: ip,
    headers: session ? { [SESSION]: session } : {},
  });
  const issued = reply.body?.meta?.borrowerSession;
  if (issued) session = issued.token;
  return reply;
}

interface Repayment {
  id: string;
  receiptNo: string;
  channel: string;
  status: string;
  amount: number;
  valueDate: string;
  externalReference: string | null;
  paymentSource: string | null;
  note: string | null;
  evidence: { id: string; fileName: string } | null;
  givenBack: number;
}
interface LoanDetail {
  view: { status: string; credit: number; outstanding: { principal: number; interest: number; fee: number; total: number } };
  repayments: Repayment[];
  disbursements: Array<{ status: string }>;
}
const loan = async (id = loanId) => (await admin.get<LoanDetail>(`/api/v1/lending/loans/${id}`)).body.data;
const posted = async (id = loanId) => (await loan(id)).repayments.filter((r) => r.status === 'POSTED');

async function startPayment(amount: string, id = loanId) {
  const reply = await borrower<{ transactionId: string; status: string; expiresAt: string | null }>(
    'POST',
    `/loans/${id}/repay`,
    { amount },
  );
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  return reply.body.data;
}

/**
 * A wallet payment started straight at the service: the borrower's request
 * limit (ten in five minutes) is used up by the tests that go through the API.
 */
async function startAtService(amountCents: number) {
  const { borrowerId } = await prisma.client.loan.findUniqueOrThrow({ where: { id: loanId }, select: { borrowerId: true } });
  return api.app.get(WalletPayments).start({
    borrower: { id: borrowerId, phoneNumber: phone },
    superAppToken: TOKEN,
    isTest: false,
    loanId,
    amount: amountCents,
  });
}

const intentOf = (transactionId: string) =>
  prisma.client.paymentIntent.findUniqueOrThrow({ where: { transactionId } });

/** Moves a payment past its two minutes, as if the borrower had cancelled the PIN. */
async function outlive(transactionId: string) {
  await prisma.client.paymentIntent.update({
    where: { transactionId },
    data: { createdAt: new Date(Date.now() - 121_000) },
  });
}

/** The gateway's confirmation body, signed as the gateway signs it. */
async function signedConfirmation(transactionId: string, paidAmount: string, bankReference?: string) {
  const intent = await intentOf(transactionId);
  return {
    accountNo: gateway.accountNo,
    paidAmount,
    paidByNumber: phone,
    token: TOKEN,
    transactionId: bankReference ?? transactionId,
    transactionTime: intent.transactionTime,
    txnRef: transactionId,
    Signature: buildSignature({
      accountNo: gateway.accountNo,
      amount: paidAmount,
      callBackURL: gateway.callbackUrl,
      companyName: gateway.companyName,
      key: gateway.key,
      token: TOKEN,
      transactionId,
      transactionTime: intent.transactionTime,
    }),
  };
}

/** Posts a callback as the BFF forwards it: the gateway's Authorization header, if any, as x-lending-authorization. */
async function callback(body: Record<string, unknown>, authorization: string | null = `Bearer ${TOKEN}`) {
  const reply = await api.call<{ httpStatus: number; message: string }>('POST', '/api/v1/lending/payment/callback', {
    body,
    clientIp: freshIp(),
    headers: authorization ? { 'x-lending-authorization': authorization } : {},
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body.data;
}

const confirm = async (transactionId: string, paidAmount: string, bankReference?: string) =>
  callback(await signedConfirmation(transactionId, paidAmount, bankReference));

async function newLoan(amount: string, product = productId): Promise<string> {
  const reply = await borrower<{ loanId: string | null; status: string }>('POST', '/applications', {
    productId: product,
    amount,
    accountNumber,
  });
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  expect(reply.body.data.loanId, JSON.stringify(reply.body.data)).toBeTruthy();
  return reply.body.data.loanId!;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/validate') {
      const ok = req.headers.authorization === `Bearer ${TOKEN}`;
      res.statusCode = ok ? 200 : 401;
      res.end(JSON.stringify(ok ? { phone } : { message: 'Invalid token' }));
    } else {
      res.end(JSON.stringify({ status: 'Success', token: 'checkout-token' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(gateway.port, '127.0.0.1', resolve));

  goTo(10);
  prisma = api.app.get(PrismaService);
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('PAY').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  await makeAndCheck('/api/v1/lending/providers', { code, name: `Payments Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '200000.00',
    reference: ref('CAP'),
  });
  const newProduct = async (productCode: string) => {
    await makeAndCheck('/api/v1/lending/products', { ...PRODUCT, providerId, code: productCode, name: `Daily interest ${productCode}` });
    const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
    const id = products.body.data.find((p) => p.code === productCode)!.id;
    await makeAndCheck(`/api/v1/lending/products/${id}/status`, { status: 'ACTIVE' });
    return id;
  };
  productId = await newProduct(code);
  secondProductId = await newProduct(`${code.slice(0, 18)}B2`);

  const signIn = await borrower('POST', '/auth/connect', { superAppToken: TOKEN });
  expect(signIn.status, JSON.stringify(signIn.body.error)).toBe(200);
  let accounts = await borrower<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await borrower('POST', '/accounts/refresh');
    accounts = await borrower('GET', '/accounts');
  }
  accountNumber = accounts.body.data[0]!.accountNumber;
  await satisfyBankDocuments(
    (method, path, body) => borrower(method, path.replace('/api/v1/lending/app', ''), body),
    admin,
  );
  loanId = await newLoan('10000');
});

afterAll(async () => {
  configureBusinessCalendar({ offsetMinutes: 180, dateOverride: null });
  await new Promise((resolve) => server?.close(resolve));
});

describe('a wallet payment', () => {
  it('blocks a second one for two minutes, and the borrower’s screen waits as long', async () => {
    const first = await startPayment('100');
    const wait = Date.parse(first.expiresAt!) - Date.now();
    expect(wait).toBeGreaterThan(90_000);
    expect(wait).toBeLessThanOrEqual(120_000);
    const second = await borrower('POST', `/loans/${loanId}/repay`, { amount: '100' });
    expect(second.status).toBe(409);

    // A cancelled PIN sends nothing: after the window the borrower can try again.
    await outlive(first.transactionId);
    const retry = await startPayment('200');
    expect(retry.transactionId).not.toBe(first.transactionId);

    // The first one was paid after all: its late confirmation counts, and so does the second's.
    expect((await confirm(first.transactionId, '100.00')).message).toBe('Payment confirmed.');
    expect((await confirm(retry.transactionId, '200.00')).message).toBe('Payment confirmed.');
    expect((await posted()).map((r) => r.amount).sort()).toEqual([10_000, 20_000]);

    // Each once, however often the gateway repeats itself.
    await confirm(first.transactionId, '100.00');
    expect(await posted()).toHaveLength(2);
  });

  it('is booked under the bank’s reference when the confirmation carries it', async () => {
    const payment = await startPayment('150');
    const reference = ft();
    expect((await confirm(payment.transactionId, '150.00', reference)).message).toBe('Payment confirmed.');
    expect((await posted()).find((r) => r.externalReference === reference)).toMatchObject({
      channel: 'SUPERAPP',
      amount: 15_000,
    });
  });

  it('is confirmed by the gateway’s signature, whatever its Authorization header says', async () => {
    // Without the header, with a token the super app refuses, or wrapped in JSON: gebeya-new takes all three.
    const cases: Array<[string, string | null]> = [
      ['120', null],
      ['130', 'Bearer not-a-token-the-super-app-knows'],
      ['140', `Bearer {"token":"${TOKEN}"}`],
    ];
    for (const [amount, authorization] of cases) {
      const payment = await startAtService(Number(amount) * 100);
      const answer = await callback(await signedConfirmation(payment.transactionId, `${amount}.00`), authorization);
      expect(answer.message, String(authorization)).toBe('Payment confirmed.');
      expect((await intentOf(payment.transactionId)).status).toBe('COMPLETED');
    }
  });

  it('is found under whichever field carries our reference, snake_case included', async () => {
    const payment = await startAtService(16_000);
    const reference = ft();
    const signed = await signedConfirmation(payment.transactionId, '160.00');
    const { txnRef: _ours, transactionId: _bank, paidAmount, ...rest } = signed;
    const answer = await callback({
      ...rest,
      txn_ref: reference,
      transaction_id: payment.transactionId,
      paid_amount: paidAmount,
    });
    expect(answer.message).toBe('Payment confirmed.');
    expect((await posted()).find((r) => r.externalReference === reference)).toMatchObject({ amount: 16_000 });
  });

  it('without a signature that verifies is refused, recorded with what it carried, and still waits', async () => {
    const payment = await startAtService(17_000);
    const { Signature: _signature, ...unsigned } = await signedConfirmation(payment.transactionId, '170.00');
    const refused = await callback({ ...unsigned, Signature: 'f'.repeat(64) });
    expect(refused).toEqual({ httpStatus: 401, message: 'Invalid signature.' });
    expect((await intentOf(payment.transactionId)).status).toBe('PENDING');

    const entry = await prisma.client.auditLog.findFirst({
      where: { action: 'PAYMENT_CALLBACK_REJECTED', resourceId: loanId },
      orderBy: { occurredAt: 'desc' },
    });
    const recorded = JSON.parse(entry?.metadata ?? '{}') as Record<string, unknown>;
    expect(recorded).toMatchObject({
      txnRef: payment.transactionId,
      strict: true,
      signaturePresent: true,
      reason: 'signature does not verify',
      // What the gateway sent, to read its format off.
      payload: { paidAmount: '170.00', txnRef: payment.transactionId, accountNo: gateway.accountNo },
    });
    // Never the token or the signature.
    expect(entry?.metadata).not.toContain(TOKEN);
    expect(entry?.metadata).not.toContain('f'.repeat(64));

    // The genuine confirmation that follows is applied.
    expect((await confirm(payment.transactionId, '170.00')).message).toBe('Payment confirmed.');
  });

  it('is not booked twice when staff recorded the same money by hand first', async () => {
    const payment = await startPayment('300');
    await outlive(payment.transactionId);
    const reference = ft();
    await makeAndCheck(`/api/v1/lending/loans/${loanId}/repayments`, {
      amount: '300',
      reference,
      source: 'BANK_TRANSFER',
      paidOn: dayAgo(10),
    });
    const receipts = (await posted()).length;

    const late = await confirm(payment.transactionId, '300.00', reference);
    expect(late.httpStatus).toBe(200);
    expect(await posted()).toHaveLength(receipts);
    expect((await loan()).view.credit).toBe(0);
    expect((await intentOf(payment.transactionId)).status).toBe('COMPLETED');
  });

  it('that was never confirmed is settled from the bank’s reference, once', async () => {
    const payment = await startPayment('400');
    const id = (await intentOf(payment.transactionId)).id;
    const request = { amount: '400', reference: ft(), paidOn: dayAgo(10) };

    // Still in its two minutes: the confirmation may be on its way.
    expect((await admin.post(`/api/v1/lending/payments/${id}/settle`, request)).status).toBe(409);
    await outlive(payment.transactionId);

    const list = await admin.get<Array<{ id: string; amount: number; startedOn: string }>>(
      '/api/v1/lending/payments/unbooked?pageSize=100',
    );
    expect(list.status, JSON.stringify(list.body.error)).toBe(200);
    expect(list.body.data.find((p) => p.id === id)).toMatchObject({ amount: 40_000 });

    const slip = await admin.post(`/api/v1/lending/payments/${id}/settle`, { ...request, reference: 'SLIP-1' });
    expect(slip.status).toBe(400);
    await makeAndCheck(`/api/v1/lending/payments/${id}/settle`, request);
    const booked = (await posted()).find((r) => r.externalReference === request.reference);
    expect(booked).toMatchObject({ channel: 'SUPERAPP', amount: 40_000 });
    const receipts = (await posted()).length;

    // The confirmation that comes after all changes nothing; nor does a second settlement.
    const late = await confirm(payment.transactionId, '400.00');
    expect(late.message).toMatch(/already processed/);
    expect(await posted()).toHaveLength(receipts);
    expect((await admin.post(`/api/v1/lending/payments/${id}/settle`, request)).status).toBe(409);
  });

  it('confirmed with another amount is refused, kept, and settled for what was paid', async () => {
    const payment = await startPayment('500');
    const answer = await confirm(payment.transactionId, '450.00');
    expect(answer.message).toMatch(/does not match/);
    const intent = await intentOf(payment.transactionId);
    expect(intent).toMatchObject({ status: 'FAILED', failureCode: 'AMOUNT_MISMATCH' });

    const list = await admin.get<Array<{ id: string; reportedAmount: number | null }>>(
      '/api/v1/lending/payments/unbooked?status=FAILED&pageSize=100',
    );
    expect(list.body.data.find((p) => p.id === intent.id)?.reportedAmount).toBe(45_000);

    const before = (await loan()).view.outstanding.total;
    await makeAndCheck(`/api/v1/lending/payments/${intent.id}/settle`, {
      amount: '450',
      reference: ft(),
      paidOn: dayAgo(10),
    });
    expect((await loan()).view.outstanding.total).toBe(before - 45_000);
  });

  it('never takes a reference that is already on a receipt', async () => {
    const taken = (await posted()).find((r) => r.externalReference)!.externalReference!;
    const manual = await admin.post(`/api/v1/lending/loans/${loanId}/repayments`, {
      amount: '50',
      reference: taken.toLowerCase(),
      source: 'BANK_TRANSFER',
      paidOn: dayAgo(10),
    });
    expect(manual.status).toBe(409);
  });
});

describe('a repayment recorded by hand', () => {
  const PDF = Buffer.from('%PDF-1.4\n% bank slip\n%%EOF\n').toString('base64');

  it('says how and when it was paid, with a reference that fits', async () => {
    const path = `/api/v1/lending/loans/${loanId}/repayments`;
    const body = { amount: '100', reference: ref('SLIP'), source: 'CASH', paidOn: dayAgo(10) };
    // A transfer carries the bank's FT reference; a teller's slip number is for cash.
    for (const reference of ['ABC123', 'FT26330ABC1', 'FT26330ABC123', body.reference]) {
      const refused = await admin.post(path, { ...body, reference, source: 'BANK_TRANSFER' });
      expect(refused.status, reference).toBe(400);
      expect(refused.body.error?.message).toMatch(/FT reference/);
    }
    expect((await admin.post(path, { ...body, paidOn: dayAgo(9) })).status).toBe(400); // tomorrow, on this clock
    expect((await admin.post(path, { amount: '100', reference: ref('SLIP') })).status).toBe(400);
    expect((await admin.post(path, { ...body, evidenceId: 'nothing' })).status).toBe(404);
  });

  it('is never more than the loan owes, when asked for or when approved', async () => {
    const path = `/api/v1/lending/loans/${loanId}/repayments`;
    const body = { reference: ref('SLIP'), source: 'CASH', paidOn: dayAgo(10) };
    const { total } = (await loan()).view.outstanding;
    const over = await admin.post(path, { ...body, amount: ((total + 1) / 100).toFixed(2) });
    expect(over.status).toBe(400);
    expect(over.body.error?.message).toMatch(/cannot be more than that/);

    // Everything owed, to the cent, is fine.
    const all = await admin.post<{ approvalId: string }>(path, { ...body, amount: (total / 100).toFixed(2) });
    expect(all.status, JSON.stringify(all.body.error)).toBe(202);

    // Until somebody has checked it, the borrower does not pay the same debt from the wallet.
    const pending = async () =>
      (await borrower<{ loan: { staffRepaymentPending: boolean } }>('GET', `/loans/${loanId}`)).body.data.loan
        .staffRepaymentPending;
    expect(await pending()).toBe(true);
    await expect(startAtService(10_000)).rejects.toThrow(/being recorded on this loan/);

    // The loan owes less by then: the checker is told, and approving records nothing.
    await api.app.get(LoanBook).repay({ loanId, amount: 1_000, channel: 'TEST', actor: SYSTEM_ACTOR });
    const receipts = (await posted()).length;
    const review = await approver.get<{ presentation: { impact: string[] } | null }>(
      `/api/v1/approvals/${all.body.data.approvalId}`,
    );
    expect(review.body.data.presentation?.impact.join(' ')).toMatch(/approving will be refused/);
    const decided = await approver.post<{ status: string }>(`/api/v1/approvals/${all.body.data.approvalId}/approve`, {
      comment: 'Checked',
    });
    expect(decided.body.data.status, JSON.stringify(decided.body)).toBe('FAILED');
    expect(await posted()).toHaveLength(receipts);
    expect((await loan()).view).toMatchObject({ status: 'ACTIVE', credit: 0 });
    expect(await pending()).toBe(false);
  });

  it('waits while the borrower is paying from the wallet', async () => {
    const path = `/api/v1/lending/loans/${loanId}/repayments`;
    const body = { amount: '10', reference: ref('SLIP'), source: 'CASH', paidOn: dayAgo(10) };
    const payment = await startAtService(10_000);
    const refused = await admin.post(path, body);
    expect(refused.status).toBe(409);
    expect(refused.body.error?.message).toMatch(/from the wallet right now/);
    // Once it has gone through, staff record theirs.
    expect((await confirm(payment.transactionId, '100.00')).message).toBe('Payment confirmed.');
    await makeAndCheck(path, body);
  });

  it('keeps the receipt, shows it to the checker and to whoever opens the loan', async () => {
    const upload = await admin.post<{ id: string; mimeType: string }>(
      `/api/v1/lending/loans/${loanId}/repayment-evidence`,
      { file: { name: '../slip.v2.pdf', content: PDF } },
    );
    expect(upload.status, JSON.stringify(upload.body.error)).toBe(201);
    expect(upload.body.data).toMatchObject({ mimeType: 'application/pdf', fileName: 'slip_v2.pdf' });
    const hidden = await admin.post(`/api/v1/lending/loans/${loanId}/repayment-evidence`, {
      file: { name: 'slip.php.pdf', content: PDF },
    });
    expect(hidden.status).toBe(400);
    expect(hidden.body.error?.message).toMatch(/extension that is not allowed/);
    const notAFile = await admin.post(`/api/v1/lending/loans/${loanId}/repayment-evidence`, {
      file: { name: 'slip.pdf', content: Buffer.from('<script>').toString('base64') },
    });
    expect(notAFile.status).toBe(400);

    const reference = ref('SLIP');
    const request = await admin.post<{ approvalId: string }>(`/api/v1/lending/loans/${loanId}/repayments`, {
      amount: '100',
      reference,
      source: 'CASH',
      paidOn: dayAgo(10),
      evidenceId: upload.body.data.id,
      note: 'Paid at the Bole branch',
    });
    expect(request.status, JSON.stringify(request.body.error)).toBe(202);
    const review = await approver.get<{
      presentation: { rows: Array<{ label: string; after: { type: string; href?: string } }> } | null;
    }>(`/api/v1/approvals/${request.body.data.approvalId}`);
    expect(review.body.data.presentation?.rows.find((r) => r.label === 'Receipt')?.after).toMatchObject({
      type: 'file',
      href: `/api/lending/repayment-evidence/${upload.body.data.id}`,
    });
    await approve(request.body.data.approvalId);

    const recorded = (await posted()).find((r) => r.externalReference === reference);
    expect(recorded).toMatchObject({
      paymentSource: 'CASH',
      note: 'Paid at the Bole branch',
      evidence: { id: upload.body.data.id },
    });
    const file = await admin.get<{ contentType: string; content: string }>(
      `/api/v1/lending/repayment-evidence/${upload.body.data.id}`,
    );
    expect(file.body.data).toMatchObject({ contentType: 'application/pdf', content: PDF });

    // The receipt belongs to that repayment now.
    const reuse = await admin.post(`/api/v1/lending/loans/${loanId}/repayments`, {
      amount: '10',
      reference: ref('SLIP'),
      source: 'CASH',
      paidOn: dayAgo(10),
      evidenceId: upload.body.data.id,
    });
    expect(reuse.status).toBe(409);

    // The borrower sees the receipt number, not the staff's note or file.
    const mine = await borrower<{ repayments: Array<Record<string, unknown>> }>('GET', `/loans/${loanId}`);
    expect(mine.status).toBe(200);
    for (const r of mine.body.data.repayments) {
      expect(r).not.toHaveProperty('note');
      expect(r).not.toHaveProperty('evidence');
    }
  });

  it('carries no charges for the days between paying and approval', async () => {
    goTo(6);
    const accrued = await admin.post('/api/v1/lending/accounting/accruals');
    expect(accrued.status, JSON.stringify(accrued.body.error)).toBe(200);
    const before = await loan();
    expect(before.view.outstanding.interest).toBeGreaterThan(0);

    const day = await admin.get<{ owed: number; earliest: string; latest: string }>(
      `/api/v1/lending/loans/${loanId}/payment-date?date=${dayAgo(9)}`,
    );
    expect(day.status, JSON.stringify(day.body.error)).toBe(200);
    expect(day.body.data.owed).toBeLessThan(before.view.outstanding.total);
    expect(day.body.data.latest).toBe(dayAgo(6));

    // Paid in full three days ago, recorded and approved today.
    const path = `/api/v1/lending/loans/${loanId}/repayments`;
    const reference = ft();
    await makeAndCheck(path, {
      amount: (day.body.data.owed / 100).toFixed(2),
      reference,
      source: 'BANK_TRANSFER',
      paidOn: dayAgo(9),
    });
    const after = await loan();
    expect(after.view).toMatchObject({ status: 'PAID_OFF', credit: 0, outstanding: { total: 0 } });
    const receipt = after.repayments.find((r) => r.externalReference === reference)!;
    expect(receipt.valueDate).toBe(dayAgo(9));
    expect(receipt.givenBack).toBe(before.view.outstanding.total - day.body.data.owed);

    // The transfer bounced: the loan owes it again, with the charges that were given back.
    await makeAndCheck(`/api/v1/lending/repayments/${receipt.id}/reverse`, { reason: 'The transfer was returned' });
    const restored = await loan();
    expect(restored.view.status).toBe('ACTIVE');
    expect(restored.view.outstanding).toEqual(before.view.outstanding);
  });

  it('is never dated further back than the settings or the loan’s last movement allow', async () => {
    const path = `/api/v1/lending/loans/${loanId}/repayments`;
    const body = { amount: '10', reference: ref('SLIP'), source: 'CASH' };
    const tooFarBack = await admin.post(path, { ...body, paidOn: dayAgo(16) });
    expect(tooFarBack.status).toBe(400);
    // The reversal above is the loan's last movement: nothing is dated before it.
    const beforeMovement = await admin.post(path, { ...body, paidOn: dayAgo(9) });
    expect(beforeMovement.status).toBe(409);
    // The form is told before anything is sent: the first day it takes, and why.
    const day = await admin.get<{ owed: number | null; earliest: string; earliestReason: string }>(
      `/api/v1/lending/loans/${loanId}/payment-date?date=${dayAgo(9)}`,
    );
    expect(day.status, JSON.stringify(day.body.error)).toBe(200);
    expect(day.body.data).toMatchObject({ owed: null, earliest: dayAgo(6), earliestReason: 'LAST_PAYMENT' });
    // Both name the day the loan really accepts, not just the settings' limit.
    const named = (reply: { body: { error?: { message?: string } } }) =>
      /\d{4}-\d{2}-\d{2}/.exec(reply.body.error?.message ?? '')?.[0];
    expect(named(tooFarBack)).toBeDefined();
    expect(named(tooFarBack)).toBe(named(beforeMovement));
  });
});

describe('a payout the bank returned', () => {
  let second = '';

  it('is not reversed while something is repaid on the loan', async () => {
    second = await newLoan('5000', secondProductId);
    await makeAndCheck(`/api/v1/lending/loans/${second}/repayments`, {
      amount: '100',
      reference: ref('SLIP'),
      source: 'CASH',
      paidOn: dayAgo(6),
    });
    const refused = await admin.post(`/api/v1/lending/loans/${second}/reverse-payout`, {
      reference: ft(),
      reason: 'The account was closed',
    });
    expect(refused.status).toBe(409);
  });

  it('takes the loan off the books, charges included, and frees the fund', async () => {
    const cash = async () =>
      Number(
        (
          await prisma.client.ledgerAccount.findUniqueOrThrow({
            where: { providerId_systemKey: { providerId, systemKey: 'CASH' } },
          })
        ).balance,
      );
    const [repayment] = await posted(second);
    await makeAndCheck(`/api/v1/lending/repayments/${repayment!.id}/reverse`, { reason: 'Entered on the wrong loan' });
    goTo(4);
    await admin.post('/api/v1/lending/accounting/accruals');
    expect((await loan(second)).view.outstanding.interest).toBeGreaterThan(0);
    const before = await cash();

    await makeAndCheck(`/api/v1/lending/loans/${second}/reverse-payout`, {
      reference: ft(),
      reason: 'The account was closed',
    });
    const after = await loan(second);
    expect(after.view).toMatchObject({ status: 'REVERSED', outstanding: { total: 0 } });
    expect(after.disbursements[0]!.status).toBe('REVERSED');
    expect(await cash()).toBe(before + 5_000);
    const lines = await prisma.client.ledgerLine.groupBy({
      by: ['accountId'],
      where: { loanId: second },
      _sum: { debit: true, credit: true },
    });
    for (const l of lines) expect(Number(l._sum.debit) - Number(l._sum.credit)).toBeCloseTo(0, 2);

    const again = await admin.post(`/api/v1/lending/loans/${second}/reverse-payout`, {
      reference: ft(),
      reason: 'The account was closed',
    });
    expect(again.status).toBe(409);
    // It takes no payment any more.
    expect((await borrower('POST', `/loans/${second}/repay`, { amount: '10' })).status).toBe(404);
  });
});

describe('a payout core banking does not confirm', () => {
  // Simulated core banking refuses an amount ending in .41 and leaves one ending in .42 unanswered.
  const cash = async () =>
    Number(
      (
        await prisma.client.ledgerAccount.findUniqueOrThrow({
          where: { providerId_systemKey: { providerId, systemKey: 'CASH' } },
        })
      ).balance,
    );
  const attemptOf = async (id: string) => {
    const list = await admin.get<
      Array<{ id: string; status: string; errorMessage: string | null; pendingApprovalId: string | null; loan: { id: string } }>
    >(
      '/api/v1/lending/disbursements?status=UNCONFIRMED&pageSize=100',
    );
    return list.body.data.find((a) => a.loan.id === id);
  };
  const resolve = (attemptId: string, body: Record<string, unknown>) =>
    admin.post<{ approvalId: string }>(`/api/v1/lending/disbursements/${attemptId}/resolve`, body);
  // Its own product: a product lends a borrower one loan at a time, and a confirmed one stays open.
  let product = '';
  beforeAll(async () => {
    const productCode = unique('UNC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    await makeAndCheck('/api/v1/lending/products', {
      ...PRODUCT,
      providerId,
      code: productCode,
      name: `Unconfirmed payouts ${productCode}`,
    });
    const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
    product = products.body.data.find((p) => p.code === productCode)!.id;
    await makeAndCheck(`/api/v1/lending/products/${product}/status`, { status: 'ACTIVE' });
  });
  const appLoan = async (id: string) =>
    (await borrower<{ loan: { status: string; payoutUnconfirmed: boolean } }>('GET', `/loans/${id}`)).body.data.loan;
  let refused = '';

  it('books the loan when the bank refused the payout: the money may still have arrived', async () => {
    const before = await cash();
    const reply = await borrower<{ loanId: string; status: string; disbursement: string }>('POST', '/applications', {
      productId: product,
      amount: '1800.41',
      accountNumber,
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ status: 'DISBURSED', disbursement: 'UNCONFIRMED' });
    refused = reply.body.data.loanId;

    const booked = await loan(refused);
    expect(booked.view.status).toBe('ACTIVE');
    expect(booked.view.outstanding.principal).toBe(180_041);
    expect(booked.disbursements[0]!.status).toBe('UNCONFIRMED');
    expect(await cash()).toBeCloseTo(before - 1_800.41, 2);
    expect((await attemptOf(refused))?.errorMessage).toMatch(/refused/);
    // The borrower sees the bank is still checking, and is told so by SMS.
    expect(await appLoan(refused)).toMatchObject({ status: 'ACTIVE', payoutUnconfirmed: true });
    let texted = false;
    for (let i = 0; i < 20 && !texted; i++) {
      const logs = await admin.get<Array<{ entityId: string | null }>>(
        '/api/v1/lending/notifications/logs?template=DISBURSEMENT_UNCONFIRMED&pageSize=100',
      );
      texted = !!logs.body.data?.some((l) => l.entityId === refused);
      if (!texted) await new Promise((r) => setTimeout(r, 250));
    }
    expect(texted).toBe(true);
    // The staff who reconcile payouts are e-mailed that it waits for them.
    let emailed: { recipient: string; status: string; subject: string } | undefined;
    for (let i = 0; i < 20 && !emailed; i++) {
      const logs = await admin.get<Array<{ entityId: string | null; recipient: string; status: string; subject: string }>>(
        '/api/v1/lending/notifications/email/logs?template=PAYOUT_UNCONFIRMED&pageSize=200',
      );
      emailed = logs.body.data?.find((l) => l.entityId === refused && l.status === 'SENT');
      if (!emailed) await new Promise((r) => setTimeout(r, 250));
    }
    expect(emailed?.recipient).toContain('@');
    expect(emailed?.subject).toMatch(/^Reconcile the payout of LN-/);
  });

  it('e-mails staff in wording platform staff edit, checked for placeholders', async () => {
    const templates = await admin.get<Array<{ code: string; subject: string; defaultSubject: string; placeholders: string[] }>>(
      '/api/v1/lending/notifications/email/templates',
    );
    expect(templates.body.data.map((t) => t.code)).toEqual(['PAYOUT_UNCONFIRMED', 'PAYOUT_UNKNOWN', 'APPLICATION_TO_REVIEW']);
    const payout = templates.body.data.find((t) => t.code === 'PAYOUT_UNCONFIRMED')!;
    expect(payout.placeholders).toContain('bankSaid');

    const wrong = await admin.patch('/api/v1/lending/notifications/email/templates/PAYOUT_UNCONFIRMED', {
      subject: 'Payout {loanNo}',
    });
    expect(wrong.status).toBe(400);
    const saved = await admin.patch('/api/v1/lending/notifications/email/templates/PAYOUT_UNCONFIRMED', {
      subject: '{platform}: reconcile {loanNumber}',
    });
    expect(saved.status, JSON.stringify(saved.body.error)).toBe(200);
    const after = await admin.get<Array<{ code: string; subject: string }>>('/api/v1/lending/notifications/email/templates');
    expect(after.body.data.find((t) => t.code === 'PAYOUT_UNCONFIRMED')?.subject).toBe('{platform}: reconcile {loanNumber}');
    // Back to the standard wording for the tests that follow.
    await admin.patch('/api/v1/lending/notifications/email/templates/PAYOUT_UNCONFIRMED', { subject: payout.defaultSubject });

    const summary = await admin.get<{ counts: { SENT: number }; emailConfigured: boolean }>(
      '/api/v1/lending/notifications/email/summary',
    );
    expect(summary.body.data.counts.SENT).toBeGreaterThan(0);
  });

  it('takes no repayment until reconciliation is over, from the borrower or from staff', async () => {
    // Straight to the service: the borrower's request limit is kept for the tests that follow.
    const payments = api.app.get(WalletPayments);
    const { borrowerId } = await prisma.client.loan.findUniqueOrThrow({
      where: { id: refused },
      select: { borrowerId: true },
    });
    await expect(
      payments.start({
        borrower: { id: borrowerId, phoneNumber: phone },
        superAppToken: TOKEN,
        isTest: false,
        loanId: refused,
        amount: 10_000,
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/checking with the bank/) });
    const recorded = await admin.post(`/api/v1/lending/loans/${refused}/repayments`, {
      amount: '100',
      reference: ref('SLIP'),
      source: 'CASH',
      paidOn: dayAgo(4),
    });
    expect(recorded.status).toBe(409);
    expect(recorded.body.error?.message).toMatch(/Reconcile it on the Disbursements page/);
    expect(await posted(refused)).toEqual([]);
  });

  it('is reversed with every charge when reconciliation finds the money did not arrive', async () => {
    await admin.post('/api/v1/lending/accounting/accruals');
    const before = await cash();
    const attempt = (await attemptOf(refused))!;

    // A reversal proves no transfer: a reference sent with it is not kept.
    const asked = await resolve(attempt.id, {
      resolution: 'FAIL',
      reference: 'FT-NOT-KEPT',
      note: 'Not on the statement of the day',
    });
    expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
    const request = await approver.get<{ after: Record<string, unknown>; presentation: { rows: Array<{ label: string }> } }>(
      `/api/v1/approvals/${asked.body.data.approvalId}`,
    );
    expect(request.body.data.after.reference).toBeUndefined();
    expect(request.body.data.presentation.rows.map((r) => r.label)).not.toContain('Core banking reference');
    // Waiting for a checker: the row says so, and a second request is refused.
    expect((await attemptOf(refused))?.pendingApprovalId).toBe(asked.body.data.approvalId);
    expect((await resolve(attempt.id, { resolution: 'FAIL', note: 'Asked twice by mistake' })).status).toBe(409);
    await approve(asked.body.data.approvalId);

    const after = await loan(refused);
    expect(after.view).toMatchObject({ status: 'REVERSED', outstanding: { total: 0 } });
    expect(after.disbursements[0]!.status).toBe('FAILED');
    expect(await cash()).toBeCloseTo(before + 1_800.41, 2);
    const lines = await prisma.client.ledgerLine.groupBy({
      by: ['accountId'],
      where: { loanId: refused },
      _sum: { debit: true, credit: true },
    });
    for (const l of lines) expect(Number(l._sum.debit) - Number(l._sum.credit)).toBeCloseTo(0, 2);
    expect(await appLoan(refused)).toMatchObject({ status: 'REVERSED', payoutUnconfirmed: false });
    expect(await attemptOf(refused)).toBeUndefined();
  });

  it('carries on as booked when reconciliation finds the money arrived', async () => {
    const id = await newLoan('2000.42', product);
    const attempt = (await attemptOf(id))!;
    expect(attempt.errorMessage).toMatch(/503/);
    // The bank's reference proves the transfer: asked for when the request is made.
    expect((await resolve(attempt.id, { resolution: 'CONFIRM', note: 'Seen on the statement' })).status).toBe(400);

    const reference = ft();
    await makeAndCheck(`/api/v1/lending/disbursements/${attempt.id}/resolve`, {
      resolution: 'CONFIRM',
      reference,
      note: 'Seen on the statement',
    });
    const after = await loan(id);
    expect(after.view.status).toBe('ACTIVE');
    expect(after.disbursements[0]).toMatchObject({ status: 'SUCCEEDED' });
    expect(await appLoan(id)).toMatchObject({ status: 'ACTIVE', payoutUnconfirmed: false });
  });
});

describe('several people at once', () => {
  it('a deadlock between two transactions is not shown to either', async () => {
    const tx = api.app.get<TransactionManager>(TRANSACTION_MANAGER);
    const ids = (await prisma.client.role.findMany({ take: 2, select: { id: true } })).map((r) => r.id);
    const touch = (id: string) =>
      prisma.db.$executeRaw`UPDATE dbo.roles SET updated_by = updated_by WHERE id = CAST(${id} AS varchar(36))`;
    let attempts = 0;
    const arrived = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    /** Takes one row, waits until the other transaction has the other row, then asks for it. */
    const cross = (mine: number) =>
      tx.run(async () => {
        attempts += 1;
        await touch(ids[mine]!);
        arrived[mine]!.resolve();
        await arrived[1 - mine]!.promise;
        await touch(ids[1 - mine]!);
      }, RETRY_DEADLOCKS);
    await Promise.all([cross(0), cross(1)]);
    expect(attempts, 'one of the two was the victim and started over').toBeGreaterThan(2);
  });

  it('taps on Pay at the same moment start one wallet payment, never two', async () => {
    // Straight to the service: the borrower's request limit would otherwise
    // turn the extra taps away before they reach it.
    const payments = api.app.get(WalletPayments);
    const { borrowerId } = await prisma.client.loan.findUniqueOrThrow({ where: { id: loanId }, select: { borrowerId: true } });
    const tap = () =>
      payments.start({ borrower: { id: borrowerId, phoneNumber: phone }, superAppToken: TOKEN, isTest: false, loanId, amount: 1_000 });
    const taps = await Promise.allSettled([tap(), tap(), tap()]);
    const started = taps.flatMap((t) => (t.status === 'fulfilled' ? [t.value] : []));
    const refused = taps.flatMap((t) => (t.status === 'rejected' ? [(t.reason as { status?: number }).status] : []));
    try {
      expect(started).toHaveLength(1);
      expect(refused).toEqual([409, 409]);
      expect(await prisma.client.paymentIntent.count({ where: { loanId, status: 'PENDING' } })).toBe(1);
    } finally {
      // Out of the way of the tests that follow.
      for (const s of started) await outlive(s.transactionId);
    }
  });

  it('repayments approved and confirmed side by side on loans of one provider all post', async () => {
    const loans = [loanId, await newLoan('2000', secondProductId)];
    const before = (await Promise.all(loans.map((id) => posted(id)))).flat().length;
    // The wallet's confirmations come late: while one is waited for, staff
    // cannot record a repayment, and while theirs waits no new one starts.
    const started: string[] = [];
    for (const id of loans) {
      const { transactionId } = await startPayment('15', id);
      await outlive(transactionId);
      started.push(transactionId);
    }
    const requests: string[] = [];
    for (const id of loans) {
      const reply = await admin.post<{ approvalId: string }>(
        `/api/v1/lending/loans/${id}/repayments`,
        { amount: '10', reference: ref('PAR'), source: 'CASH', paidOn: dayToIso(today()) },
      );
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(202);
      requests.push(reply.body.data.approvalId);
    }
    const [decided, confirmed] = await Promise.all([
      Promise.all(
        requests.map((id) => approver.post<{ status: string }>(`/api/v1/approvals/${id}/approve`, { comment: 'ok' })),
      ),
      // Each confirmation three times at once, as a gateway that retries does.
      Promise.all([...started, ...started, ...started].map((id) => confirm(id, '15.00'))),
    ]);
    expect(confirmed.map((c) => c.httpStatus)).toEqual(confirmed.map(() => 200));
    expect(decided.map((d) => [d.status, d.body.data?.status, d.body.error?.message])).toEqual(
      requests.map(() => [200, 'APPROVED', undefined]),
    );
    expect((await Promise.all(loans.map((id) => posted(id)))).flat()).toHaveLength(before + 2 * loans.length);
  });
});

describe('through all of it', () => {
  it('the provider’s books balance and agree with the loans', async () => {
    const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    expect(checks.status).toBe(200);
    expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
  });
});
