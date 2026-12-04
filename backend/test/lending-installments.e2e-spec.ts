import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { configureBusinessCalendar, dayFromInstant, dayToIso, isoToDay } from '#modules/lending/domain/business-date.js';
import {
  accrue,
  applyPayment,
  delinquency,
  openLoan,
  reversePayment,
  totalOutstanding,
  type LoanState,
  type PaymentAllocation,
} from '#modules/lending/domain/engine.js';
import { compileTerms, type CompiledTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// An installment loan lived through the API, night by night: an installment
// paid on its due date, one missed and paid in part, one falling due while an
// earlier one is still overdue, a payment ahead of time, an earlier receipt
// reversed after later ones, and the payoff after maturity. At every step the
// loan the API shows is the loan the engine works out from the same events,
// and the provider's books balance at the end.

const api = useApi();
const SESSION = 'x-lending-borrower-session';
const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const ip = freshIp();
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');

/** ETB 12,000 over 120 days in four installments of 3,000, due every 30 days. */
const PRODUCT = {
  description: 'Four monthly installments.',
  minAmount: '1000',
  maxAmount: '50000',
  durationDays: 120,
  installmentCount: 4,
  serviceFeeType: 'PERCENT',
  serviceFeeValue: '1',
  interestType: 'PERCENT_DAILY',
  interestValue: '0.05',
  interestBasis: 'SIMPLE',
  accrueInterestAfterMaturity: false,
  penaltyRules: [
    { fromDay: 1, toDay: 1, type: 'FIXED', value: '50', frequency: 'ONCE' },
    { fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '0.5', frequency: 'DAILY' },
  ],
  requiresScoring: false,
  requiresReview: false,
  allowConcurrentLoans: true,
  documentTypeIds: [],
};

let admin: ApiClient;
let approver: ApiClient;
let prisma: PrismaService;
let session = '';
let providerId = '';
let loanId = '';

/** The test lives in the past, so no other file's loans are moved along with it. */
const REAL_TODAY = dayFromInstant(new Date());
const START = REAL_TODAY - 200;
let businessDay = START;
const goTo = (day: number) => {
  businessDay = day;
  configureBusinessCalendar({ offsetMinutes: 180, dateOverride: dayToIso(day) });
};

async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string }>(`/api/v1/approvals/${approvalId}/approve`, { comment: 'Checked' });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  expect(reply.body.data.status, JSON.stringify(reply.body.data)).toBe('APPROVED');
}

async function makeAndCheck(path: string, body: unknown) {
  const reply = await admin.post<{ approvalId: string }>(path, body);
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

interface Installment {
  number: number;
  dueDate: string;
  principalDue: number;
  principalPaid: number;
  penaltyAccrued: number;
  penaltyPaid: number;
  status: string;
}
interface View {
  status: string;
  asOf: string;
  outstanding: { principal: number; interest: number; fee: number; penalty: number; tax: number; total: number };
  lifetime: Record<string, number>;
  daysPastDue: number;
  overduePrincipal: number;
  amountDueNow: number;
  nextInstallment: {
    number: number;
    dueDate: string;
    amount: number;
    payToday: number;
    principal: number;
    principalDueBy: number;
    charges: number;
  } | null;
  installments: Installment[];
  terms: LoanTerms;
  repaymentBehavior: string | null;
}
interface Receipt {
  id: string;
  receiptNo: string;
  amount: number;
  status: string;
  principal: number;
  penalty: number;
  fee: number;
  interest: number;
  tax: number;
  excess: number;
  externalReference: string | null;
}
interface Detail {
  view: View;
  repayments: Receipt[];
}

const detail = async () => {
  const reply = await admin.get<Detail>(`/api/v1/lending/loans/${loanId}`);
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  return reply.body.data;
};
const view = async () => (await detail()).view;

async function runAccruals() {
  const reply = await admin.post('/api/v1/lending/accounting/accruals');
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
}

/** A payment received at the branch today, recorded by a maker and approved by a checker. */
async function repay(amount: number): Promise<Receipt> {
  const reference = ref('SLIP');
  await makeAndCheck(`/api/v1/lending/loans/${loanId}/repayments`, {
    amount: (amount / 100).toFixed(2),
    reference,
    source: 'CASH',
    paidOn: dayToIso(businessDay),
  });
  const receipt = (await detail()).repayments.find((r) => r.externalReference === reference);
  expect(receipt, 'the receipt is on the loan').toBeDefined();
  return receipt!;
}

// The engine's own account of the same loan, fed the same events.
let terms: CompiledTerms;
let model: LoanState;
const allocations = new Map<string, PaymentAllocation>();
const modelAt = (day: number) => accrue(model, terms, day).state;
function modelPay(receipt: Receipt, amount: number) {
  model = modelAt(businessDay);
  const paid = applyPayment(model, amount);
  model = paid.state;
  allocations.set(receipt.id, paid.allocation);
  return paid.allocation;
}

/** The API's view of the loan is the engine's, to the santim. */
async function expectAsModel(): Promise<View> {
  const v = await view();
  const now = modelAt(businessDay);
  expect(v.asOf).toBe(dayToIso(businessDay));
  expect(v.status).toBe(now.status);
  expect(v.outstanding).toEqual({
    principal: now.principal,
    interest: now.interest,
    fee: now.fee,
    penalty: now.penalty,
    tax: now.tax,
    total: totalOutstanding(now),
  });
  expect(v.installments.map((i) => [i.number, i.principalPaid, i.penaltyAccrued, i.penaltyPaid])).toEqual(
    now.installments.map((i) => [i.number, i.principalPaid, i.penaltyAccrued, i.penaltyPaid]),
  );
  expect(v.daysPastDue).toBe(delinquency(now, businessDay).daysPastDue);
  expect(v.overduePrincipal).toBe(delinquency(now, businessDay).overduePrincipal);
  return v;
}

const statuses = (v: View) => v.installments.map((i) => i.status);

beforeAll(async () => {
  goTo(START);
  prisma = api.app.get(PrismaService);
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('INS').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  await makeAndCheck('/api/v1/lending/providers', { code, name: `Installment Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '100000.00',
    reference: ref('CAP'),
  });
  await makeAndCheck('/api/v1/lending/products', { ...PRODUCT, providerId, code, name: `Four installments ${code}` });
  const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  const productId = products.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`/api/v1/lending/products/${productId}/status`, { status: 'ACTIVE' });

  const signIn = await borrower('POST', '/auth/test-login', { phone });
  expect(signIn.status, JSON.stringify(signIn.body.error)).toBe(200);
  let accounts = await borrower<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await borrower('POST', '/accounts/refresh');
    accounts = await borrower('GET', '/accounts');
  }
  await satisfyBankDocuments(
    (method, path, body) => borrower(method, path.replace('/api/v1/lending/app', ''), body),
    admin,
  );
  const applied = await borrower<{ loanId: string | null }>('POST', '/applications', {
    productId,
    amount: '12000',
    accountNumber: accounts.body.data[0]!.accountNumber,
  });
  expect(applied.status, JSON.stringify(applied.body.error)).toBe(200);
  expect(applied.body.data.loanId, JSON.stringify(applied.body.data)).toBeTruthy();
  loanId = applied.body.data.loanId!;

  const opened = await view();
  terms = compileTerms(opened.terms);
  model = openLoan(terms, START).state;
});

afterAll(() => {
  configureBusinessCalendar({ offsetMinutes: 180, dateOverride: null });
});

describe('an installment loan through the API', () => {
  it('is paid out with four installments of 3,000.00, due every 30 days, all upcoming', async () => {
    const v = await expectAsModel();
    expect(v.installments.map((i) => [isoToDay(i.dueDate) - START, i.principalDue])).toEqual([
      [30, 300_000],
      [60, 300_000],
      [90, 300_000],
      [120, 300_000],
    ]);
    expect(statuses(v)).toEqual(['UPCOMING', 'UPCOMING', 'UPCOMING', 'UPCOMING']);
    expect(v.nextInstallment).toMatchObject({ number: 1, principal: 300_000, principalDueBy: 300_000 });
  });

  it('installment 1, paid on its due date with the amount shown, carries no penalty', async () => {
    goTo(START + 30);
    await runAccruals();
    const before = await expectAsModel();
    expect(statuses(before)[0]).toBe('DUE_TODAY');
    expect(before.daysPastDue).toBe(0);
    const amount = before.nextInstallment!.payToday;
    expect(amount).toBe(before.nextInstallment!.amount); // due today: nothing more builds up

    const receipt = await repay(amount);
    const allocation = modelPay(receipt, amount);
    expect(receipt).toMatchObject({ principal: 300_000, penalty: 0, excess: 0 });
    expect(allocation.installments).toEqual([{ number: 1, principal: 300_000, penalty: 0 }]);
    const after = await expectAsModel();
    expect(statuses(after)).toEqual(['PAID', 'UPCOMING', 'UPCOMING', 'UPCOMING']);
    expect(after.nextInstallment?.number).toBe(2);
    const row = await prisma.client.loanInstallment.findFirstOrThrow({ where: { loanId, number: 1 } });
    expect(row.settledAt).not.toBeNull();

    goTo(START + 31);
    await runAccruals();
    expect((await expectAsModel()).outstanding.penalty).toBe(0);
  });

  it('installment 2, missed: charged from the day after its due date, on that installment alone', async () => {
    goTo(START + 65);
    await runAccruals();
    const v = await expectAsModel();
    expect(v.daysPastDue).toBe(5);
    expect(statuses(v)).toEqual(['PAID', 'OVERDUE', 'UPCOMING', 'UPCOMING']);
    // ETB 50 once, then 0.5% of 3,000.00 a day for five days.
    expect(v.installments.map((i) => i.penaltyAccrued)).toEqual([0, 5_000 + 5 * 1_500, 0, 0]);
    expect(v.overduePrincipal).toBe(300_000);
    expect(v.amountDueNow).toBe(300_000 + v.outstanding.interest + v.outstanding.fee + v.outstanding.penalty + v.outstanding.tax);
    // Its row in the database says the same.
    const stored = await prisma.client.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(stored.daysPastDue).toBe(5);
  });

  it('a payment short of the charges pays installment 2’s penalty first and leaves it overdue', async () => {
    const receipt = await repay(10_000);
    const allocation = modelPay(receipt, 10_000);
    expect(receipt.penalty).toBe(10_000);
    expect(allocation.installments).toEqual([{ number: 2, principal: 0, penalty: 10_000 }]);
    const v = await expectAsModel();
    expect(v.daysPastDue).toBe(5);
    expect(v.installments[1]!.penaltyAccrued - v.installments[1]!.penaltyPaid).toBe(2_500);
  });

  it('on installment 3’s due date, with 2 still overdue: what is due now covers both', async () => {
    goTo(START + 90);
    await runAccruals();
    const v = await expectAsModel();
    expect(statuses(v)).toEqual(['PAID', 'OVERDUE', 'DUE_TODAY', 'UPCOMING']);
    expect(v.daysPastDue).toBe(30);
    expect(v.installments[2]!.penaltyAccrued).toBe(0); // not late until tomorrow
    // The borrower's own app shows the same figures.
    const mine = await borrower<{ loan: View }>('GET', `/loans/${loanId}`);
    expect(mine.status, JSON.stringify(mine.body.error)).toBe(200);
    expect(mine.body.data.loan.amountDueNow).toBe(v.amountDueNow);
    expect(mine.body.data.loan.installments).toEqual(v.installments);

    // Paying what the app asks for now leaves nothing late tomorrow.
    expect(v.amountDueNow).toBe(600_000 + v.outstanding.interest + v.outstanding.fee + v.outstanding.penalty + v.outstanding.tax);
    const receipt = await repay(v.amountDueNow);
    const allocation = modelPay(receipt, v.amountDueNow);
    expect(allocation.installments.map((i) => [i.number, i.principal])).toEqual([
      [2, 300_000],
      [3, 300_000],
    ]);
    expect(statuses(await expectAsModel())).toEqual(['PAID', 'PAID', 'PAID', 'UPCOMING']);

    goTo(START + 91);
    await runAccruals();
    const tomorrow = await expectAsModel();
    expect(tomorrow.daysPastDue).toBe(0);
    expect(tomorrow.outstanding.penalty).toBe(0);
  });

  it('a payment ahead of time goes to installment 4 and lowers the interest from the next day', async () => {
    goTo(START + 100);
    await runAccruals();
    const before = await expectAsModel();
    const charges = before.outstanding.total - before.outstanding.principal;
    const receipt = await repay(charges + 100_000);
    const allocation = modelPay(receipt, charges + 100_000);
    expect(allocation.installments).toEqual([{ number: 4, principal: 100_000, penalty: 0 }]);
    const after = await expectAsModel();
    expect(after.nextInstallment).toMatchObject({ number: 4, principal: 200_000, principalDueBy: 200_000 });
  });

  it('reversing an earlier receipt after later ones: the money still paid covers the oldest installments', async () => {
    // Five days on, before the nightly run has caught up, the day-30 receipt
    // turns out not to have been paid.
    goTo(START + 105);
    const first = (await detail()).repayments.find((r) => r.principal === 300_000 && r.penalty === 0)!;
    await makeAndCheck(`/api/v1/lending/repayments/${first.id}/reverse`, { reason: 'The slip was not honoured' });
    // Charged to today on what was owed before the reversal, then the reversal.
    model = reversePayment(modelAt(businessDay), allocations.get(first.id)!);

    const v = await expectAsModel();
    // 7,000.00 of principal is still paid: installments 1 and 2, and 1,000.00 of
    // installment 3 — so the loan is 15 days late (from installment 3's due
    // date), not 75 (from installment 1's).
    expect(v.installments.map((i) => i.principalPaid)).toEqual([300_000, 300_000, 100_000, 0]);
    expect(statuses(v)).toEqual(['PAID', 'PAID', 'OVERDUE', 'UPCOMING']);
    expect(v.daysPastDue).toBe(15);
    expect(v.overduePrincipal).toBe(200_000);
    expect(v.outstanding.principal).toBe(500_000);

    // From tomorrow, the penalty runs on what installment 3 is short, and on nothing else.
    goTo(START + 106);
    await runAccruals();
    const next = await expectAsModel();
    expect(next.installments.map((i) => i.penaltyAccrued - i.penaltyPaid)).toEqual([0, 0, 1_000, 0]);
  });

  it('what is due now after the reversal clears the arrears it opened', async () => {
    goTo(START + 110);
    await runAccruals();
    const v = await expectAsModel();
    const receipt = await repay(v.amountDueNow);
    modelPay(receipt, v.amountDueNow);
    const after = await expectAsModel();
    expect(after.daysPastDue).toBe(0);
    expect(statuses(after)).toEqual(['PAID', 'PAID', 'PAID', 'UPCOMING']);
    expect(after.outstanding.principal).toBe(300_000);
  });

  it('missed at maturity: penalties go on, interest stops, and the payoff closes it as late', async () => {
    goTo(START + 125);
    await runAccruals();
    const v = await expectAsModel();
    expect(v.daysPastDue).toBe(5);
    expect(v.nextInstallment).toBeNull();
    expect(v.amountDueNow).toBe(v.outstanding.total);
    const interestAtMaturity = modelAt(START + 120).interestAccrued;
    expect(v.lifetime.interestAccrued).toBe(interestAtMaturity);

    const receipt = await repay(v.outstanding.total);
    modelPay(receipt, v.outstanding.total);
    const closed = await view();
    expect(closed.status).toBe('PAID_OFF');
    expect(closed.repaymentBehavior).toBe('LATE');
    expect(statuses(closed)).toEqual(['PAID', 'PAID', 'PAID', 'PAID']);
    const rows = await prisma.client.loanInstallment.findMany({ where: { loanId } });
    expect(rows.every((r) => r.settledAt !== null)).toBe(true);
    expect(closed.lifetime).toMatchObject({
      principalPaid: 1_200_000,
      interestPaid: model.interestAccrued,
      penaltyPaid: model.penaltyAccrued,
      feePaid: model.feeCharged,
      taxPaid: model.taxAccrued,
    });
  });

  it('leaves the provider’s books balanced and in agreement with the loans', async () => {
    const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    expect(checks.status).toBe(200);
    expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
  });
});
