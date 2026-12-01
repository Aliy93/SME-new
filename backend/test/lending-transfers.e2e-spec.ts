import { dayFromInstant, dayToIso } from '#modules/lending/domain/business-date.js';
import { readXlsxRows } from '#modules/lending/kernel/infrastructure/xlsx-reader.js';
import { DEMO_PHONES } from '../prisma/demo-accounts.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// The register of collected income and tax moved out of a provider's fund: what
// can be transferred is the ledger's balance, two people can never move the
// same money, and a reversed payment or transfer puts it back.

const api = useApi();
const SESSION = 'x-lending-borrower-session';
const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const ip = freshIp();
const today = dayToIso(dayFromInstant(new Date()));
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');

let admin: ApiClient;
let approver: ApiClient;
let session = '';
let providerId = '';
let loanId = '';

type Component = 'INTEREST' | 'FEE' | 'PENALTY' | 'TAX';
interface Position {
  component: Component;
  available: number;
  transferred: number;
  pendingApprovalId: string | null;
  lastAccounts: { fromAccount: string; toAccount: string } | null;
}
interface Transfer {
  id: string;
  component: Component;
  amount: number;
  reference: string;
  status: string;
  requestedBy: string;
  approvedBy: string;
  reversedBy: string | null;
}

const decide = (id: string, as = approver) =>
  as.post<{ status: string; failureReason?: string | null }>(`/api/v1/approvals/${id}/approve`, { comment: 'Checked' });

async function approve(id: string) {
  const reply = await decide(id);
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

const positions = async () => {
  const reply = await admin.get<Position[]>(`/api/v1/lending/accounting/transfers/positions?providerId=${providerId}`);
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  return new Map(reply.body.data.map((p) => [p.component, p]));
};
const available = async (component: Component) => (await positions()).get(component)!.available;
const register = async () =>
  (await admin.get<Transfer[]>(`/api/v1/lending/accounting/transfers?providerId=${providerId}&from=${today}&to=${today}`)).body.data;
const booksBalance = async () => {
  const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
    `/api/v1/lending/accounting/verification?providerId=${providerId}`,
  );
  expect(checks.body.data.length).toBeGreaterThan(10);
  expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
};
const transfer = (component: Component, amount: string, over: Record<string, unknown> = {}) =>
  admin.post<{ approvalId: string }>('/api/v1/lending/accounting/transfers', {
    providerId,
    component,
    amount,
    reference: ref('TRF'),
    fromAccount: '1000000000001',
    toAccount: 'GL-4100',
    transferredOn: today,
    ...over,
  });
const repay = (amount: string) =>
  makeAndCheck(`/api/v1/lending/loans/${loanId}/repayments`, {
    amount,
    reference: ref('SLIP'),
    source: 'CASH',
    paidOn: today,
  });

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('TRF').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  await makeAndCheck('/api/v1/lending/providers', { code, name: `Transfers Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '50000.00',
    reference: ref('CAP'),
  });
  await makeAndCheck('/api/v1/lending/products', {
    providerId,
    code,
    name: `Fee loan ${code}`,
    description: 'Thirty days, one instalment.',
    minAmount: '500',
    maxAmount: '20000',
    durationDays: 30,
    installmentCount: 1,
    serviceFeeType: 'PERCENT',
    serviceFeeValue: '5',
    interestType: 'PERCENT_DAILY',
    interestValue: '0.1',
    interestBasis: 'SIMPLE',
    accrueInterestAfterMaturity: false,
    penaltyRules: [],
    requiresScoring: false,
  });
  const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  const productId = products.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`/api/v1/lending/products/${productId}/status`, { status: 'ACTIVE' });

  await borrower('POST', '/auth/test-login', { phone });
  let accounts = await borrower<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await borrower('POST', '/accounts/refresh');
    accounts = await borrower('GET', '/accounts');
  }
  await satisfyBankDocuments((method, path, body) => borrower(method, path.replace('/api/v1/lending/app', ''), body), admin);
  const application = await borrower<{ loanId: string | null }>('POST', '/applications', {
    productId,
    amount: '10000',
    accountNumber: accounts.body.data[0]!.accountNumber,
  });
  expect(application.status, JSON.stringify(application.body.error)).toBe(200);
  loanId = application.body.data.loanId!;
});

describe('what can be transferred', () => {
  it('is nothing until it is collected, whatever has been charged', async () => {
    expect(await available('FEE')).toBe(0);
    expect((await transfer('FEE', '1')).status).toBe(409);
  });

  it('is what repayments collected, set aside on the ledger', async () => {
    await repay('300');
    const now = await positions();
    expect(now.get('FEE')!.available).toBe(30_000); // the service fee (500.00) is paid first
    expect(now.get('INTEREST')!.available).toBe(0);
    await booksBalance();
  });

  it('never includes principal', async () => {
    await repay('1000');
    const now = await positions();
    expect(now.get('FEE')!.available).toBe(50_000);
    expect([...now.values()].reduce((sum, p) => sum + p.available, 0)).toBeLessThan(130_000);
    await booksBalance();
  });
});

describe('a transfer', () => {
  it('above the balance is refused when it is asked for', async () => {
    const reply = await transfer('FEE', '500.01');
    expect(reply.status).toBe(409);
    expect(reply.body.error?.message).toMatch(/Only .*500\.00.* left/);
  });

  it.each([
    ['in the future', { transferredOn: '2999-01-01' }],
    ['between the same account', { toAccount: '1000000000001' }],
    ['without accounts', { fromAccount: '' }],
    ['of nothing', { amount: '0' }],
    ['of something else', { component: 'PRINCIPAL' }],
  ])('%s is refused', async (_name, over) => {
    expect((await transfer('FEE', '10', over)).status).toBe(400);
  });

  it('waits for a checker, one at a time for each kind, and never its own maker', async () => {
    const first = await transfer('FEE', '400');
    expect(first.status, JSON.stringify(first.body.error)).toBe(202);
    // A second maker cannot commit the same balance.
    expect((await transfer('FEE', '400')).status).toBe(409);
    expect((await positions()).get('FEE')!.pendingApprovalId).toBe(first.body.data.approvalId);
    expect((await decide(first.body.data.approvalId, admin)).status).toBe(403);
    expect(await available('FEE')).toBe(50_000);
    await approve(first.body.data.approvalId);

    const now = (await positions()).get('FEE')!;
    expect(now).toMatchObject({ available: 10_000, transferred: 40_000, pendingApprovalId: null });
    expect(now.lastAccounts).toEqual({ fromAccount: '1000000000001', toAccount: 'GL-4100' });
    expect((await register())[0]).toMatchObject({
      component: 'FEE',
      amount: 40_000,
      status: 'POSTED',
      // Staff sign in with their mobile number: it names them on the records they make.
      requestedBy: DEMO_PHONES.admin,
    });
    await booksBalance();
  });

  it('is refused at approval when the money is gone by then', async () => {
    const request = await transfer('FEE', '100');
    expect(request.status).toBe(202);
    // The payment whose fee it is gets reversed meanwhile.
    const loan = await admin.get<{ repayments: Array<{ id: string; status: string; amount: number }> }>(
      `/api/v1/lending/loans/${loanId}`,
    );
    const last = loan.body.data.repayments.find((r) => r.status === 'POSTED' && r.amount === 100_000)!;
    await makeAndCheck(`/api/v1/lending/repayments/${last.id}/reverse`, { reason: 'Entered by mistake' });
    expect(await available('FEE')).toBe(-10_000); // transferred already: owed back to the fund
    const decision = await decide(request.body.data.approvalId);
    expect(decision.body.data?.status ?? 'REFUSED').not.toBe('APPROVED');
    expect(await available('FEE')).toBe(-10_000);
    await booksBalance();
    await repay('1000');
    expect(await available('FEE')).toBe(10_000);
  });

  it('cannot use a bank reference twice', async () => {
    const reference = ref('TRF');
    const first = await transfer('FEE', '10', { reference });
    await approve(first.body.data.approvalId);
    const again = await transfer('FEE', '10', { reference: reference.toLowerCase() });
    expect(again.status).toBe(409);
    expect(again.body.error?.message).toContain('already on a transfer');
  });
});

describe('capital and tax references', () => {
  it('are refused when asked for again, not only when the checker approves', async () => {
    const capital = { providerId, direction: 'INJECT', amount: '10.00', reference: ref('CAP') };
    await makeAndCheck('/api/v1/lending/accounting/capital', capital);
    const again = await admin.post('/api/v1/lending/accounting/capital', capital);
    expect(again.status).toBe(409);
    expect(again.body.error?.message).toContain('already been posted');
  });
});

describe('two people at once', () => {
  it('can never move more than there is', async () => {
    // Both ask for everything at the same moment; whatever got past the first
    // check is approved side by side, twice over.
    const all = ((await available('FEE')) / 100).toFixed(2);
    const asked = await Promise.all([transfer('FEE', all), transfer('FEE', all)]);
    const waiting = asked.filter((r) => r.status === 202).map((r) => r.body.data.approvalId);
    expect(waiting.length).toBeGreaterThanOrEqual(1);
    const decided = await Promise.all([...waiting, ...waiting].map((id) => decide(id)));
    expect(decided.filter((r) => r.status === 200 && r.body.data.status === 'APPROVED')).toHaveLength(1);
    expect(await available('FEE')).toBe(0);
    await booksBalance();
  });
});

describe('a transfer recorded by mistake', () => {
  it('is reversed by a checker, and its reference can be used again', async () => {
    const [latest] = (await register()).filter((t) => t.status === 'POSTED');
    const request = await admin.post<{ approvalId: string }>(
      `/api/v1/lending/accounting/transfers/${latest!.id}/reverse`,
      { reason: 'Recorded on the wrong provider' },
    );
    expect(request.status, JSON.stringify(request.body.error)).toBe(202);
    await approve(request.body.data.approvalId);
    const reversed = (await register()).find((t) => t.id === latest!.id)!;
    expect(reversed.status).toBe('REVERSED');
    expect(await available('FEE')).toBe(latest!.amount);
    await booksBalance();
    const again = await admin.post(`/api/v1/lending/accounting/transfers/${latest!.id}/reverse`, {
      reason: 'Recorded on the wrong provider',
    });
    expect(again.status).toBe(409);
    expect((await transfer('FEE', '1', { reference: latest!.reference })).status).toBe(202);
  });
});

describe('the register', () => {
  it('is exported, and belongs to those who may see the books', async () => {
    const reply = await admin.get<{ content: string }>(
      `/api/v1/lending/accounting/transfers/export?providerId=${providerId}&from=${today}&to=${today}&format=xlsx`,
    );
    expect(reply.status).toBe(200);
    const rows = readXlsxRows(Buffer.from(reply.body.data.content, 'base64'));
    expect(rows.length).toBe((await register()).length + 1);
    const jdoe = await api.as('jdoe');
    expect((await jdoe.get(`/api/v1/lending/accounting/transfers?providerId=${providerId}`)).status).toBe(403);
  });
});
