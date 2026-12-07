import {
  freshIp,
  unique,
  uniquePhone,
  useApi,
  type ApiClient,
  type ApiReply,
} from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// The staff side of a loan's life, end to end: a product that asks for a
// provider document and a loan officer's review; the borrower's document
// reviewed by staff; the application approved and disbursed; then every money
// change under maker–checker (manual repayment, its reversal, a write-off) and
// a borrower's phone change — with the ledger balanced at the end.

const api = useApi();
const FIRST_PASSWORD = 'Qz7!vexing-Larkspur-41';
const NEW_PASSWORD = 'Wm3#humble-Kestrel-88';
const SESSION = 'x-lending-borrower-session';

let admin: ApiClient;
let approver: ApiClient;
let providerId = '';
let productId = '';
let documentTypeId = '';
let session = '';
let borrowerId = '';
let accountNumber = '';
let loanId = '';
const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
const ip = freshIp();
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');

async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string }>(`/api/v1/approvals/${approvalId}/approve`, {
    comment: 'Checked',
  });
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  expect(reply.body.data.status).toBe('APPROVED');
}

/** A change the maker requests and the checker approves. */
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
  // A session issued or renewed by the call comes back in the envelope, as the BFF reads it.
  const issued = reply.body?.meta?.borrowerSession;
  if (issued) session = issued.token;
  return reply;
}

interface LoanDetail {
  view: { status: string; outstanding: { principal: number; fee: number; total: number } };
  repayments: Array<{ id: string; channel: string; status: string; amount: number }>;
}
const loan = async () => (await admin.get<LoanDetail>(`/api/v1/lending/loans/${loanId}`)).body.data;

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('SF').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  await makeAndCheck('/api/v1/lending/providers', { code, name: `Staff Flow Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '100000.00',
    reference: ref('CAP'),
  });

  const typeName = unique('Licence number').slice(0, 60);
  await makeAndCheck('/api/v1/lending/document-types', { scope: 'PRODUCT', providerId, name: typeName, kind: 'TEXT' });
  const types = await admin.get<Array<{ id: string; name: string }>>('/api/v1/lending/document-types');
  documentTypeId = types.body.data.find((t) => t.name === typeName)!.id;

  await makeAndCheck('/api/v1/lending/products', {
    providerId,
    code,
    name: `Reviewed loan ${code}`,
    description: 'Reviewed by a loan officer.',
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
    requiresReview: true,
    documentTypeIds: [documentTypeId],
  });
  const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  productId = products.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`/api/v1/lending/products/${productId}/status`, { status: 'ACTIVE' });

  const signIn = await borrower('POST', '/auth/test-login', { phone });
  expect(signIn.status, JSON.stringify(signIn.body.error)).toBe(200);
  let accounts = await borrower<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await borrower('POST', '/accounts/refresh');
    accounts = await borrower('GET', '/accounts');
  }
  accountNumber = accounts.body.data[0]!.accountNumber;
  await satisfyBankDocuments((method, path, body) => borrower(method, path.replace('/api/v1/lending/app', ''), body), admin);
});

/** A new staff account, signed in after its first-login password change; optionally confined to this spec's provider. */
async function newStaff(role: string, confined: boolean): Promise<ApiClient> {
  const username = uniquePhone(); // staff sign in with their mobile number
  const created = await admin.post<{ id: string }>(
    '/api/v1/users',
    {
      phoneNumber: username,
      email: `${unique('staff.')}@example.com`,
      fullName: 'Lending Staff',
      password: FIRST_PASSWORD,
      roles: [role],
    },
    { 'idempotency-key': crypto.randomUUID() },
  );
  expect(created.status, JSON.stringify(created.body.error)).toBe(201);

  if (confined) {
    const scope = await admin.put<{ providerId: string }>(`/api/v1/lending/staff-scopes/${created.body.data.id}`, { providerId });
    expect(scope.status, JSON.stringify(scope.body.error)).toBe(200);
    expect(scope.body.data.providerId).toBe(providerId);
  }

  return api.signInFirstTime(username, FIRST_PASSWORD, NEW_PASSWORD);
}

describe('borrower documents', () => {
  let documentId = '';

  it('keeps a borrower from applying until the product’s document is approved', async () => {
    const eligibility = await borrower<{ eligible: boolean; documentsReady: boolean; documents: Array<{ typeId: string }> }>(
      'GET',
      `/products/${productId}/eligibility`,
    );
    expect(eligibility.body.data).toMatchObject({ eligible: true, documentsReady: false });
    expect(eligibility.body.data.documents.map((d) => d.typeId)).toContain(documentTypeId);

    const refused = await borrower('POST', '/applications', { productId, amount: '5000', accountNumber });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
  });

  it('queues what the borrower provides for the provider’s reviewers', async () => {
    const sent = await borrower<{ id: string; version: number }>('POST', '/documents', {
      documentTypeId,
      value: 'LIC-2026-000123',
    });
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
    expect(sent.body.data.version).toBe(1);
    documentId = sent.body.data.id;

    const queue = await admin.get<Array<{ id: string; borrower: { id: string } }>>(
      '/api/v1/lending/documents?owner=providers&pageSize=100',
    );
    expect(queue.status).toBe(200);
    const row = queue.body.data.find((d) => d.id === documentId);
    expect(row).toBeDefined();
    borrowerId = row!.borrower.id;
  });

  it('is decided by the provider’s own staff, not the bank’s', async () => {
    const byBank = await admin.post(`/api/v1/lending/documents/${documentId}/decision`, { decision: 'APPROVE' });
    expect(byBank.status).toBe(403);

    // A super user sees every provider and cannot be confined to one.
    const me = await admin.get<{ id: string }>('/api/v1/users/me');
    const confined = await admin.put(`/api/v1/lending/staff-scopes/${me.body.data.id}`, { providerId });
    expect(confined.status).toBe(400);

    const officer = await newStaff('LOAN_OFFICER', true);
    // Scoped staff see their own provider only: other providers are simply not there.
    const visible = await officer.get<Array<{ id: string }>>('/api/v1/lending/products');
    expect(visible.status, JSON.stringify(visible.body.error)).toBe(200);
    expect(visible.body.data.map((p) => p.id)).toEqual([productId]);

    const decision = await officer.post(`/api/v1/lending/documents/${documentId}/decision`, { decision: 'APPROVE' });
    expect(decision.status, JSON.stringify(decision.body.error)).toBe(200);
    const eligibility = await borrower<{ documentsReady: boolean }>('GET', `/products/${productId}/eligibility`);
    expect(eligibility.body.data.documentsReady).toBe(true);
  });
});

describe('an application under review', () => {
  let applicationId = '';

  it('waits for a loan officer instead of disbursing', async () => {
    const reply = await borrower<{ applicationId: string; status: string; loanId: string | null }>(
      'POST',
      '/applications',
      { productId, amount: '5000', accountNumber },
    );
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ status: 'SUBMITTED', loanId: null });
    applicationId = reply.body.data.applicationId;

    const list = await admin.get<Array<{ id: string }>>('/api/v1/lending/applications?status=SUBMITTED&pageSize=100');
    expect(list.body.data.some((a) => a.id === applicationId)).toBe(true);
    const detail = await admin.get(`/api/v1/lending/applications/${applicationId}`);
    expect(detail.status, JSON.stringify(detail.body.error)).toBe(200);
  });

  it('is approved and disbursed by staff', async () => {
    const reply = await admin.post<{ loanId: string; disbursement: string }>(
      `/api/v1/lending/applications/${applicationId}/approve`,
      { note: 'Looks good' },
    );
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.disbursement).toBe('SUCCEEDED');
    loanId = reply.body.data.loanId;
    expect((await loan()).view).toMatchObject({ status: 'ACTIVE', outstanding: { principal: 500_000, fee: 10_000 } });

    const again = await admin.post(`/api/v1/lending/applications/${applicationId}/approve`, {});
    expect(again.status).toBe(409);

    // Decided, it is still found under "All" and by its number, not only under its status.
    const detail = await admin.get<{ applicationNo: string }>(`/api/v1/lending/applications/${applicationId}`);
    const all = await admin.get<Array<{ id: string }>>('/api/v1/lending/applications?pageSize=100');
    expect(all.body.data.some((a) => a.id === applicationId)).toBe(true);
    const byNumber = await admin.get<Array<{ id: string }>>(
      `/api/v1/lending/applications?q=${detail.body.data.applicationNo}`,
    );
    expect(byNumber.body.data.map((a) => a.id)).toEqual([applicationId]);
    const waiting = await admin.get<Array<{ id: string }>>('/api/v1/lending/applications?status=SUBMITTED&pageSize=100');
    expect(waiting.body.data.some((a) => a.id === applicationId)).toBe(false);
  });
});

describe('money changes, under maker–checker', () => {
  let repaymentId = '';

  it('posts a manual repayment only once a checker approves it', async () => {
    const reference = ref('BANK');
    const request = await admin.post<{ approvalId: string }>(`/api/v1/lending/loans/${loanId}/repayments`, {
      amount: '1100',
      source: 'CASH',
      paidOn: new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10),
      reference,
    });
    expect(request.status, JSON.stringify(request.body.error)).toBe(202);
    expect((await loan()).repayments).toEqual([]);

    // The checker's link to the loan is an address of the console, not of the API.
    const review = await approver.get<{ presentation: { subject: { href: string } | null } | null }>(
      `/api/v1/approvals/${request.body.data.approvalId}`,
    );
    expect(review.body.data.presentation?.subject?.href).toBe(`/admin/loans/${loanId}`);

    await approve(request.body.data.approvalId);
    const after = await loan();
    expect(after.repayments[0]).toMatchObject({ channel: 'MANUAL', status: 'POSTED', amount: 110_000 });
    expect(after.view.outstanding).toMatchObject({ fee: 0, principal: 400_000 });
    repaymentId = after.repayments[0]!.id;

  });

  it('lists the receipt and totals it', async () => {
    const list = await admin.get<Array<{ id: string }>>('/api/v1/lending/repayments?pageSize=200');
    expect(list.status).toBe(200);
    expect(list.body.data.some((r) => r.id === repaymentId)).toBe(true);
    expect((await admin.get('/api/v1/lending/repayments/totals')).status).toBe(200);
  });

  it('reverses a repayment, so the loan owes that money again', async () => {
    await makeAndCheck(`/api/v1/lending/repayments/${repaymentId}/reverse`, { reason: 'Posted to the wrong loan' });
    const after = await loan();
    expect(after.repayments[0]!.status).toBe('REVERSED');
    expect(after.view.outstanding).toMatchObject({ fee: 10_000, principal: 500_000 });
  });

  it('writes a loan off', async () => {
    await makeAndCheck(`/api/v1/lending/loans/${loanId}/write-off`, { reason: 'Borrower unreachable (test)' });
    const after = await loan();
    expect(after.view.status).toBe('WRITTEN_OFF');
    expect(after.view.outstanding.total).toBe(0);
  });

  it('keeps the provider’s books balanced through all of it', async () => {
    const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
  });
});

describe('a borrower’s phone number', () => {
  it('changes only through an approved request, and the old number no longer signs in', async () => {
    const newPhone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const request = await admin.post<{ approvalId: string }>(`/api/v1/lending/borrowers/${borrowerId}/phone-change`, {
      newPhoneNumber: newPhone,
      reason: 'Customer changed SIM (test)',
    });
    expect(request.status, JSON.stringify(request.body.error)).toBe(202);
    const approval = `/api/v1/approvals/${request.body.data.approvalId}/approve`;

    // Not by the maker, and not by an approver of one provider: a borrower belongs to all of them.
    expect((await admin.post(approval, {})).status).toBe(403);
    const confined = await newStaff('APPROVER', true);
    expect([403, 404]).toContain((await confined.post(approval, {})).status);
    const decided = await approver.post<{ status: string }>(approval, { comment: 'Verified at the branch' });
    expect(decided.status, JSON.stringify(decided.body.error)).toBe(200);
    expect(decided.body.data.status).toBe('APPROVED');
    const detail = await admin.get<{ phoneNumber: string }>(`/api/v1/lending/borrowers/${borrowerId}`);
    expect(detail.status, JSON.stringify(detail.body.error)).toBe(200);
    expect(detail.body.data.phoneNumber).toBe(`251${newPhone.slice(1)}`);

    // The session was issued for the old number: it no longer stands.
    expect((await borrower('GET', '/me')).status).toBe(401);

    // The old number opens nothing (it may be someone else's SIM now)…
    session = '';
    const old = await borrower<unknown>('POST', '/auth/test-login', { phone });
    expect(old.status).toBe(403);
    expect(old.body.error?.message).toMatch(/no longer linked/);
    // …the new one opens the same borrower.
    const fresh = await borrower<unknown>('POST', '/auth/test-login', { phone: newPhone });
    expect(fresh.status, JSON.stringify(fresh.body.error)).toBe(200);
    const me = await borrower<{ phoneNumber: string }>('GET', '/me');
    expect(me.body.data.phoneNumber).toBe(`251${newPhone.slice(1)}`);
    const loans = await borrower<Array<{ id: string }>>('GET', '/loans');
    expect(loans.body.data.map((l) => l.id)).toContain(loanId);
  });
});
