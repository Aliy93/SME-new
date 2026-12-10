import { createHash } from 'node:crypto';
import {
  freshIp,
  unique,
  uniquePhone,
  useApi,
  type ApiClient,
  type ApiReply,
} from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';
import { SETTINGS, type Settings } from '#core/application/ports/settings.port.js';
import { WaitingApplications } from '#modules/lending/origination/application/waiting-applications.service.js';

// Applying while documents are still being checked: the application waits,
// and moves on by itself once the provider's reviewer approves the last one
// — straight to a paid-out loan for an instant product, to a loan officer
// for a reviewed one. A document can also be asked only by products lending
// more than a set amount.

const api = useApi();
const FIRST_PASSWORD = 'Qz7!vexing-Larkspur-41';
const NEW_PASSWORD = 'Wm3#humble-Kestrel-88';
const SESSION = 'x-lending-borrower-session';

let admin: ApiClient;
let approver: ApiClient;
let officer: ApiClient;
let providerId = '';
let licenceTypeId = '';
let statementTypeId = '';
const products = { instant: '', reviewed: '', small: '' };

interface Eligibility {
  eligible: boolean;
  reasonCode: string;
  documentsReady: boolean;
  documentsSent: boolean;
  reviewHours: number;
  documents: Array<{ typeId: string; status: string }>;
}
interface BorrowerApplication {
  id: string;
  status: string;
  loanId: string | null;
  reviewNote: string | null;
  lapsesAt: string | null;
  checklist: Array<{ typeId: string; status: string }>;
}

async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string }>(`/api/v1/approvals/${approvalId}/approve`, { comment: 'Checked' });
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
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

/** A borrower with their own phone number and session. */
function newBorrower() {
  const phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const ip = freshIp();
  let session = '';
  const call = async <T>(method: string, path: string, body?: unknown): Promise<ApiReply<T>> => {
    const reply = await api.call<T>(method, `/api/v1/lending/app${path}`, {
      body,
      clientIp: ip,
      headers: session ? { [SESSION]: session } : {},
    });
    const issued = reply.body?.meta?.borrowerSession;
    if (issued) session = issued.token;
    return reply;
  };
  return {
    call,
    accountNumber: '',
    async signIn() {
      const signIn = await call('POST', '/auth/test-login', { phone });
      expect(signIn.status, JSON.stringify(signIn.body.error)).toBe(200);
      let accounts = await call<Array<{ accountNumber: string }>>('GET', '/accounts');
      if (accounts.body.data.length === 0) {
        await call('POST', '/accounts/refresh');
        accounts = await call('GET', '/accounts');
      }
      this.accountNumber = accounts.body.data[0]!.accountNumber;
      await satisfyBankDocuments((method, path, body) => call(method, path.replace('/api/v1/lending/app', ''), body), admin);
    },
    sendText(documentTypeId: string, value: string) {
      return call<{ id: string }>('POST', '/documents', { documentTypeId, value });
    },
    apply(productId: string, amount = '5000') {
      return call<{ applicationId: string; status: string; loanId: string | null }>('POST', '/applications', {
        productId,
        amount,
        accountNumber: this.accountNumber,
      });
    },
    eligibility(productId: string) {
      return call<Eligibility>('GET', `/products/${productId}/eligibility`);
    },
    application(id: string) {
      return call<BorrowerApplication>('GET', `/applications/${id}`);
    },
  };
}

/** Reads until `done` holds or ten seconds pass: the move on runs after the reviewer's answer. */
async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  const until = Date.now() + 10_000;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function product(code: string, extra: Record<string, unknown>) {
  await makeAndCheck('/api/v1/lending/products', {
    providerId,
    code,
    name: `Waiting ${code}`,
    description: 'Applied for while documents are checked.',
    minAmount: '500',
    maxAmount: '50000',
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
    documentTypeIds: [licenceTypeId, statementTypeId],
    ...extra,
  });
  const list = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  const id = list.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`/api/v1/lending/products/${id}/status`, { status: 'ACTIVE' });
  return id;
}

/** A document the officer finds in the provider's queue and approves. */
async function officerApproves(documentId: string) {
  const decision = await officer.post(`/api/v1/lending/documents/${documentId}/decision`, { decision: 'APPROVE' });
  expect(decision.status, JSON.stringify(decision.body.error)).toBe(200);
}

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('WA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);

  await makeAndCheck('/api/v1/lending/providers', { code, name: `Waiting Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', {
    providerId,
    direction: 'INJECT',
    amount: '200000.00',
    reference: unique('CAP').replace(/[^\w.-]/g, ''),
  });

  const licence = unique('Licence').slice(0, 60);
  const statement = unique('Statement').slice(0, 60);
  await makeAndCheck('/api/v1/lending/document-types', { scope: 'PRODUCT', providerId, name: licence, kind: 'TEXT' });
  await makeAndCheck('/api/v1/lending/document-types', {
    scope: 'PRODUCT',
    providerId,
    name: statement,
    kind: 'TEXT',
    askAboveAmount: '10000',
  });
  const types = await admin.get<Array<{ id: string; name: string; askAboveAmount: string | null }>>(
    '/api/v1/lending/document-types',
  );
  licenceTypeId = types.body.data.find((t) => t.name === licence)!.id;
  const statementType = types.body.data.find((t) => t.name === statement)!;
  statementTypeId = statementType.id;
  expect(Number(statementType.askAboveAmount)).toBe(10000);

  products.instant = await product(`${code}I`, {});
  products.reviewed = await product(`${code}R`, { requiresReview: true });
  products.small = await product(`${code}S`, { maxAmount: '10000' });

  // The provider's own reviewer: provider documents are theirs to decide.
  const username = uniquePhone(); // staff sign in with their mobile number
  const created = await admin.post<{ id: string }>(
    '/api/v1/users',
    {
      phoneNumber: username,
      email: `${unique('wa.officer.')}@example.com`,
      fullName: 'Waiting Officer',
      password: FIRST_PASSWORD,
      roles: ['LOAN_OFFICER'],
    },
    { 'idempotency-key': crypto.randomUUID() },
  );
  expect(created.status, JSON.stringify(created.body.error)).toBe(201);
  const scope = await admin.put(`/api/v1/lending/staff-scopes/${created.body.data.id}`, { providerId });
  expect(scope.status, JSON.stringify(scope.body.error)).toBe(200);
  officer = await api.signInFirstTime(username, FIRST_PASSWORD, NEW_PASSWORD);
});

describe('a document asked only by larger products', () => {
  it('is asked by a product lending more than its amount, not by a smaller one', async () => {
    const someone = newBorrower();
    await someone.signIn();
    const large = await someone.eligibility(products.instant);
    expect(large.body.data.documents.map((d) => d.typeId)).toEqual(expect.arrayContaining([licenceTypeId, statementTypeId]));
    const small = await someone.eligibility(products.small);
    const asked = small.body.data.documents.map((d) => d.typeId);
    expect(asked).toContain(licenceTypeId);
    expect(asked).not.toContain(statementTypeId);
  });
});

describe('an instant loan applied for while documents are checked', () => {
  const borrower = newBorrower();
  let applicationId = '';
  const documentIds: string[] = [];

  beforeAll(() => borrower.signIn());

  it('needs every document sent before applying', async () => {
    const before = await borrower.eligibility(products.instant);
    expect(before.body.data).toMatchObject({ eligible: true, documentsReady: false, documentsSent: false });
    const refused = await borrower.apply(products.instant);
    expect(refused.status).toBe(409);
    expect(refused.body.error?.message).toMatch(/Send your documents first/);
  });

  it('waits for the documents still being checked, and holds the borrower to one such application', async () => {
    for (const typeId of [licenceTypeId, statementTypeId]) {
      const sent = await borrower.sendText(typeId, unique('DOC'));
      expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
      documentIds.push(sent.body.data.id);
    }
    const ready = await borrower.eligibility(products.instant);
    expect(ready.body.data).toMatchObject({ documentsReady: false, documentsSent: true, reviewHours: 4 });

    const reply = await borrower.apply(products.instant);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ status: 'AWAITING_DOCUMENTS', loanId: null });
    applicationId = reply.body.data.applicationId;

    const mine = await borrower.application(applicationId);
    expect(mine.body.data.status).toBe('AWAITING_DOCUMENTS');
    expect(mine.body.data.lapsesAt).not.toBeNull();
    expect(mine.body.data.checklist.map((d) => d.status)).toEqual(['PENDING', 'PENDING']);

    // One application waiting for documents per lender.
    const second = await borrower.eligibility(products.reviewed);
    expect(second.body.data).toMatchObject({ eligible: false, reasonCode: 'AWAITING_DOCUMENTS' });
  });

  it('shows staff the waiting loan, and cannot be approved by hand', async () => {
    const list = await admin.get<Array<{ id: string }>>('/api/v1/lending/applications?status=AWAITING_DOCUMENTS&pageSize=100');
    expect(list.body.data.some((a) => a.id === applicationId)).toBe(true);
    const detail = await admin.get<{ status: string; lapsesAt: string | null }>(`/api/v1/lending/applications/${applicationId}`);
    expect(detail.body.data).toMatchObject({ status: 'AWAITING_DOCUMENTS' });
    expect(detail.body.data.lapsesAt).not.toBeNull();
    const byHand = await admin.post(`/api/v1/lending/applications/${applicationId}/approve`, {});
    expect(byHand.status).toBe(409);

    const queue = await officer.get<Array<{ id: string; loanWaiting: { applicationNo: string; amount: number } | null }>>(
      '/api/v1/lending/documents?owner=all&only=loanWaiting&pageSize=100',
    );
    expect(queue.status, JSON.stringify(queue.body.error)).toBe(200);
    const row = queue.body.data.find((d) => d.id === documentIds[0]);
    expect(row?.loanWaiting).toMatchObject({ amount: 500_000 });
  });

  it('becomes a loan and is paid out once the last document is approved', async () => {
    await officerApproves(documentIds[0]!);
    // One document still waits: nothing moves yet.
    expect((await borrower.application(applicationId)).body.data.status).toBe('AWAITING_DOCUMENTS');

    await officerApproves(documentIds[1]!);
    // APPROVED while the payout is on its way, DISBURSED once the bank confirms it.
    const after = await eventually(
      () => borrower.application(applicationId),
      (reply) => !['AWAITING_DOCUMENTS', 'APPROVED'].includes(reply.body.data.status),
    );
    expect(after.body.data.status).toBe('DISBURSED');
    expect(after.body.data.loanId).not.toBeNull();
    const loan = await admin.get<{ view: { status: string; outstanding: { principal: number } } }>(
      `/api/v1/lending/loans/${after.body.data.loanId}`,
    );
    expect(loan.body.data.view).toMatchObject({ status: 'ACTIVE', outstanding: { principal: 500_000 } });

    // Staff see the versions the decision relied on (the checklist is only kept while open).
    const decided = await admin.get<{
      checklist: unknown[];
      documentSnapshot: Array<{ documentId: string; version: number; approvedBy: string | null; fileName: string | null }>;
    }>(`/api/v1/lending/applications/${applicationId}`);
    expect(decided.body.data.checklist).toEqual([]);
    expect(decided.body.data.documentSnapshot.map((d) => d.documentId).sort()).toEqual([...documentIds].sort());
    for (const d of decided.body.data.documentSnapshot) {
      expect(d).toMatchObject({ version: 1, approvedBy: expect.any(String) });
    }
  });
});

describe('a reviewed loan applied for while documents are checked', () => {
  const borrower = newBorrower();
  let applicationId = '';
  let documentId = '';

  beforeAll(() => borrower.signIn());

  it('goes to a loan officer once its document is approved', async () => {
    const sent = await borrower.sendText(licenceTypeId, unique('DOC'));
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
    documentId = sent.body.data.id;
    // The reviewed product asks for the statement too (it lends more than 10,000).
    const statement = await borrower.sendText(statementTypeId, unique('DOC'));
    expect(statement.status, JSON.stringify(statement.body.error)).toBe(200);

    const reply = await borrower.apply(products.reviewed);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.status).toBe('AWAITING_DOCUMENTS');
    applicationId = reply.body.data.applicationId;

    await officerApproves(documentId);
    await officerApproves(statement.body.data.id);
    const after = await eventually(
      () => borrower.application(applicationId),
      (r) => r.body.data.status !== 'AWAITING_DOCUMENTS',
    );
    expect(after.body.data.status).toBe('SUBMITTED');

    const approved = await admin.post<{ disbursement: string }>(`/api/v1/lending/applications/${applicationId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.body.error)).toBe(200);
    expect(approved.body.data.disbursement).toBe('SUCCEEDED');
  });
});

describe('while disbursements to core banking are switched off', () => {
  const fresh = newBorrower();
  const reviewed = newBorrower();
  const waiting = newBorrower();
  let reviewedId = '';
  let waitingId = '';
  const waitingDocuments: string[] = [];

  const send = (on: boolean) =>
    api.app.get<Settings>(SETTINGS).update({ 'lending.disbursementsEnabled': on }, null);
  const sendDocuments = async (borrower: ReturnType<typeof newBorrower>) => {
    const ids: string[] = [];
    for (const typeId of [licenceTypeId, statementTypeId]) {
      const sent = await borrower.sendText(typeId, unique('DOC'));
      expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
      ids.push(sent.body.data.id);
    }
    return ids;
  };
  const detail = async (id: string) =>
    (await admin.get<{ status: string; now: { eligible: boolean } | null; hold: { code: string } | null }>(
      `/api/v1/lending/applications/${id}`,
    )).body.data;

  beforeAll(async () => {
    for (const borrower of [fresh, reviewed, waiting]) await borrower.signIn();
    for (const borrower of [fresh, reviewed]) {
      for (const id of await sendDocuments(borrower)) await officerApproves(id);
    }
    const asked = await reviewed.apply(products.reviewed);
    expect(asked.body.data.status, JSON.stringify(asked.body.error)).toBe('SUBMITTED');
    reviewedId = asked.body.data.applicationId;
    waitingDocuments.push(...(await sendDocuments(waiting)));
    const held = await waiting.apply(products.instant);
    expect(held.body.data.status, JSON.stringify(held.body.error)).toBe('AWAITING_DOCUMENTS');
    waitingId = held.body.data.applicationId;
    await send(false);
  });
  afterAll(() => send(true));

  it.each(['instant', 'reviewed'] as const)('nobody can apply for a loan (%s)', async (kind) => {
    const answer = await fresh.eligibility(products[kind]);
    expect(answer.body.data).toMatchObject({ eligible: false, reasonCode: 'DISBURSEMENTS_PAUSED' });
    const refused = await fresh.apply(products[kind]);
    expect(refused.status).toBe(409);
    expect(refused.body.error?.message).toMatch(/Loans are paused/);
  });

  it('an application under review cannot be approved, and the page says why', async () => {
    expect(await detail(reviewedId)).toMatchObject({
      status: 'SUBMITTED',
      now: { eligible: false },
      hold: { code: 'DISBURSEMENTS_PAUSED' },
    });
    const refused = await admin.post(`/api/v1/lending/applications/${reviewedId}/approve`, {});
    expect(refused.status).toBe(409);
    expect(refused.body.error?.message).toMatch(/switched off/);
    expect((await detail(reviewedId)).status).toBe('SUBMITTED');
  });

  it('one waiting for documents stays waiting when they are approved', async () => {
    for (const id of waitingDocuments) await officerApproves(id);
    await api.app.get(WaitingApplications).sweep();
    expect(await detail(waitingId)).toMatchObject({
      status: 'AWAITING_DOCUMENTS',
      hold: { code: 'DISBURSEMENTS_PAUSED' },
    });
  });

  it('all of it goes on once they are switched on again', async () => {
    await send(true);
    await api.app.get(WaitingApplications).sweep();
    const after = await eventually(
      () => waiting.application(waitingId),
      (reply) => !['AWAITING_DOCUMENTS', 'APPROVED'].includes(reply.body.data.status),
    );
    expect(after.body.data.status).toBe('DISBURSED');
    const approved = await admin.post<{ disbursement: string }>(`/api/v1/lending/applications/${reviewedId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.body.error)).toBe(200);
    expect(approved.body.data.disbursement).toBe('SUCCEEDED');
    expect((await fresh.eligibility(products.instant)).body.data.eligible).toBe(true);
  });
});

describe('a waiting application the borrower no longer wants', () => {
  const borrower = newBorrower();

  beforeAll(() => borrower.signIn());

  it('takes a document file of nearly a megabyte (over 1 MB as base64 JSON)', async () => {
    // A bank document no product of this size asks for, so it touches no other test.
    const name = unique('Scanned ID').slice(0, 60);
    await makeAndCheck('/api/v1/lending/document-types', {
      scope: 'GLOBAL',
      name,
      kind: 'FILE',
      askAboveAmount: '1000000000',
    });
    const types = await admin.get<Array<{ id: string; name: string }>>('/api/v1/lending/document-types');
    const typeId = types.body.data.find((t) => t.name === name)!.id;
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.from(`%${'x'.repeat(900 * 1024)}\n`),
      Buffer.from('%%EOF\n'),
    ]);
    const sent = await borrower.call<{ id: string }>('POST', '/documents', {
      documentTypeId: typeId,
      file: { name: 'National ID.pdf', content: pdf.toString('base64') },
    });
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
  });

  it('takes a document sent in pieces, no request over 300 KB', async () => {
    const name = unique('Scanned licence').slice(0, 60);
    await makeAndCheck('/api/v1/lending/document-types', {
      scope: 'GLOBAL',
      name,
      kind: 'FILE',
      askAboveAmount: '1000000000',
    });
    const types = await admin.get<Array<{ id: string; name: string }>>('/api/v1/lending/document-types');
    const typeId = types.body.data.find((t) => t.name === name)!.id;
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n'),
      Buffer.from(`%${'y'.repeat(889 * 1024)}\n`),
      Buffer.from('%%EOF\n'),
    ]);

    const started = await borrower.call<{ uploadId: string; partBytes: number; parts: number }>('POST', '/uploads', {
      fileName: 'National ID.pdf',
      size: pdf.length,
      sha256: createHash('sha256').update(pdf).digest('hex'),
    });
    expect(started.status, JSON.stringify(started.body.error)).toBe(200);
    const { uploadId, partBytes, parts } = started.body.data;
    expect(parts).toBe(Math.ceil(pdf.length / partBytes));
    for (let index = 0; index < parts; index++) {
      const body = { index, content: pdf.subarray(index * partBytes, (index + 1) * partBytes).toString('base64') };
      expect(JSON.stringify(body).length).toBeLessThan(300 * 1024);
      const part = await borrower.call('POST', `/uploads/${uploadId}/parts`, body);
      expect(part.status, JSON.stringify(part.body.error)).toBe(200);
    }

    const sent = await borrower.call<{ id: string; version: number }>('POST', '/documents', { documentTypeId: typeId, uploadId });
    expect(sent.status, JSON.stringify(sent.body.error)).toBe(200);
    const stored = await admin.get<{ document: { sizeBytes: number; sha256: string } }>(
      `/api/v1/lending/documents/${sent.body.data.id}`,
    );
    expect(stored.body.data.document.sizeBytes).toBe(pdf.length);
    expect(stored.body.data.document.sha256).toBe(createHash('sha256').update(pdf).digest('hex'));

    // Used once: the pieces are gone with the document stored.
    const again = await borrower.call('POST', '/documents', { documentTypeId: typeId, uploadId });
    expect(again.status).toBe(404);
  });

  it('can be withdrawn, with POST as the app sends it, or with DELETE', async () => {
    await borrower.sendText(licenceTypeId, unique('DOC'));
    await borrower.sendText(statementTypeId, unique('DOC'));
    const reply = await borrower.apply(products.instant);
    expect(reply.body.data.status).toBe('AWAITING_DOCUMENTS');
    const withdrawn = await borrower.call('POST', `/applications/${reply.body.data.applicationId}/withdraw`);
    expect(withdrawn.status, JSON.stringify(withdrawn.body.error)).toBe(200);
    expect((await borrower.application(reply.body.data.applicationId)).body.data.status).toBe('CANCELLED');
    // Only once.
    expect((await borrower.call('POST', `/applications/${reply.body.data.applicationId}/withdraw`)).status).toBe(409);

    // Free to apply again; this one goes the older way.
    expect((await borrower.eligibility(products.instant)).body.data.eligible).toBe(true);
    const again = await borrower.apply(products.instant);
    expect(again.body.data.status).toBe('AWAITING_DOCUMENTS');
    const byDelete = await borrower.call('DELETE', `/applications/${again.body.data.applicationId}`);
    expect(byDelete.status, JSON.stringify(byDelete.body.error)).toBe(200);
  });
});
