import { readFileSync } from 'node:fs';
import { LENDING_PERMISSION_CATALOGUE } from '#modules/lending/domain/access/permission-codes.js';
import { dayFromInstant, dayToIso } from '#modules/lending/domain/business-date.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { readXlsxRows } from '#modules/lending/kernel/infrastructure/xlsx-reader.js';
import {
  freshIp,
  unique,
  uniquePhone,
  useApi,
  type ApiClient,
  type ApiReply,
} from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// Staff confined to a branch or a district. Three borrowers with loans, in two
// branches of one district and one of another; every staff screen, report,
// export, document and approval is asked for by someone who holds every lending
// permission but works for some branches only.

const api = useApi();
const FIRST_PASSWORD = 'Qz7!vexing-Larkspur-41';
const NEW_PASSWORD = 'Wm3#humble-Kestrel-88';
const SESSION = 'x-lending-borrower-session';
const PDF = Buffer.from('%PDF-1.4\n% e2e receipt\n%%EOF\n').toString('base64');
const today = dayToIso(dayFromInstant(new Date()));
const letters = (prefix: string) => unique(prefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');
const V1 = '/api/v1';
const L = '/api/v1/lending';

interface Party {
  branch: string;
  phone: string;
  ip: string;
  session: string;
  id: string;
  loanId: string;
  loanNumber: string;
  applicationId: string;
  applicationNo: string;
  repaymentId: string;
  evidenceId: string;
  documentId: string;
  writeOffId: string;
}

let admin: ApiClient;
let approver: ApiClient;
let providerId = '';
let loanProductId = '';
let reviewProductId = '';
let roleCode = '';
let documentTypeId = '';
let officer: ApiClient; // Bole branch
let officerId = '';
let manager: ApiClient; // the Addis Ababa district
let bole: Party;
let piassa: Party;
let bahirDar: Party;

async function approve(id: string, as = approver) {
  const reply = await as.post<{ status: string }>(`${V1}/approvals/${id}/approve`, { comment: 'Checked' });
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

async function makeAndCheckPatch(path: string, body: unknown) {
  const reply = await admin.patch<{ approvalId: string }>(path, body);
  expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(202);
  await approve(reply.body.data.approvalId);
}

function borrowerCall(party: Party) {
  return async <T>(method: string, path: string, body?: unknown): Promise<ApiReply<T>> => {
    const reply = await api.call<T>(method, `${L}/app${path}`, {
      body,
      clientIp: party.ip,
      headers: party.session ? { [SESSION]: party.session } : {},
    });
    const issued = reply.body?.meta?.borrowerSession;
    if (issued) party.session = issued.token;
    return reply;
  };
}

/** A borrower of a branch with a loan, a receipt, a waiting application and a waiting document. */
async function newParty(branch: string): Promise<Party> {
  const party: Party = {
    branch,
    phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    ip: freshIp(),
    session: '',
    id: '',
    loanId: '',
    loanNumber: '',
    applicationId: '',
    applicationNo: '',
    repaymentId: '',
    evidenceId: '',
    documentId: '',
    writeOffId: '',
  };
  const call = borrowerCall(party);
  await call('POST', '/auth/test-login', { phone: party.phone });
  let accounts = await call<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await call('POST', '/accounts/refresh');
    accounts = await call('GET', '/accounts');
  }
  const accountNumber = accounts.body.data[0]!.accountNumber;
  await satisfyBankDocuments((method, path, body) => call(method, path.replace(`${L}/app`, ''), body), admin);

  const found = await admin.get<Array<{ id: string }>>(`${L}/borrowers?q=${party.phone}`);
  party.id = found.body.data[0]!.id;
  const moved = await admin.put(`${L}/borrowers/${party.id}/branch`, { branchCode: branch });
  expect(moved.status, JSON.stringify(moved.body.error)).toBe(200);

  const lent = await call<{ loanId: string }>('POST', '/applications', {
    productId: loanProductId,
    amount: '10000',
    accountNumber,
  });
  expect(lent.status, JSON.stringify(lent.body.error)).toBe(200);
  party.loanId = lent.body.data.loanId;
  const loan = await admin.get<{ view: { loanNumber: string; status: string } }>(`${L}/loans/${party.loanId}`);
  expect(loan.body.data.view.status).toBe('ACTIVE');
  party.loanNumber = loan.body.data.view.loanNumber;

  const asked = await call<{ applicationId: string; status: string }>('POST', '/applications', {
    productId: reviewProductId,
    amount: '600',
    accountNumber,
  });
  expect(asked.status, JSON.stringify(asked.body.error)).toBe(200);
  expect(asked.body.data.status).toBe('SUBMITTED');
  party.applicationId = asked.body.data.applicationId;
  const waiting = await admin.get<Array<{ id: string; applicationNo: string }>>(
    `${L}/applications?borrowerId=${party.id}&pageSize=100`,
  );
  party.applicationNo = waiting.body.data.find((a) => a.id === party.applicationId)!.applicationNo;

  const receipt = await admin.post<{ id: string }>(`${L}/loans/${party.loanId}/repayment-evidence`, {
    file: { name: 'slip.pdf', content: PDF },
  });
  expect(receipt.status, JSON.stringify(receipt.body.error)).toBeLessThan(300);
  party.evidenceId = receipt.body.data.id;
  await makeAndCheck(`${L}/loans/${party.loanId}/repayments`, {
    amount: '100',
    reference: ref('SLIP'),
    source: 'CASH',
    paidOn: today,
    evidenceId: party.evidenceId,
  });
  const paid = await admin.get<{ repayments: Array<{ id: string }> }>(`${L}/loans/${party.loanId}`);
  party.repaymentId = paid.body.data.repayments[0]!.id;

  const documents = await admin.get<Array<{ id: string; borrower: { id: string } }>>(
    `${L}/documents?status=ALL&q=${party.phone}`,
  );
  party.documentId = documents.body.data[0]!.id;
  return party;
}

/** A new staff account with every lending permission, confined to some units (none: every branch). */
async function newStaff(units: Array<{ kind: string; code: string }>, provider?: string) {
  const username = uniquePhone(); // staff sign in with their mobile number
  const created = await admin.post<{ id: string }>(
    `${V1}/users`,
    {
      phoneNumber: username,
      email: `${unique('branch.')}@example.com`,
      fullName: 'Branch Staff',
      password: FIRST_PASSWORD,
      roles: [roleCode],
    },
    { 'idempotency-key': crypto.randomUUID() },
  );
  expect(created.status, JSON.stringify(created.body.error)).toBe(201);
  const id = created.body.data.id;
  if (units.length) {
    const scope = await admin.put<{ units: Array<{ kind: string; code: string }> }>(`${L}/staff-scopes/${id}/units`, { units });
    expect(scope.status, JSON.stringify(scope.body.error)).toBe(200);
    expect(scope.body.data.units).toMatchObject(units);
  }
  if (provider) {
    const scope = await admin.put(`${L}/staff-scopes/${id}`, { providerId: provider });
    expect(scope.status, JSON.stringify(scope.body.error)).toBe(200);
  }
  return { id, username, client: await api.signInFirstTime(username, FIRST_PASSWORD, NEW_PASSWORD) };
}

/** What identifies a party in any answer. */
const marks = (p: Party) => [p.loanNumber, p.applicationNo, p.id, p.loanId, `251${p.phone.slice(1)}`, p.phone];
const mentions = (text: string, p: Party) => marks(p).filter((mark) => text.includes(mark));

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = letters('BR');
  await makeAndCheck(`${L}/providers`, { code, name: `Branch Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>(`${L}/providers`);
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`${L}/accounting/capital`, { providerId, direction: 'INJECT', amount: '500000.00', reference: ref('CAP') });

  const product = (suffix: string, over: Record<string, unknown>) => ({
    providerId,
    code: `${code}${suffix}`.slice(-20),
    name: `Branch loan ${code}${suffix}`,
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
    allowConcurrentLoans: true,
    ...over,
  });
  await makeAndCheck(`${L}/products`, product('A', {}));
  await makeAndCheck(`${L}/products`, product('B', { requiresReview: true }));
  const products = await admin.get<Array<{ id: string; name: string }>>(`${L}/products`);
  loanProductId = products.body.data.find((p) => p.name === `Branch loan ${code}A`)!.id;
  reviewProductId = products.body.data.find((p) => p.name === `Branch loan ${code}B`)!.id;
  await makeAndCheck(`${L}/products/${loanProductId}/status`, { status: 'ACTIVE' });
  await makeAndCheck(`${L}/products/${reviewProductId}/status`, { status: 'ACTIVE' });

  // A bank document, so each borrower has one staff review.
  const documentName = unique('Branch paper ').slice(0, 60);
  await makeAndCheck(`${L}/document-types`, { scope: 'GLOBAL', name: documentName, kind: 'TEXT' });
  const types = await admin.get<Array<{ id: string; name: string }>>(`${L}/document-types`);
  documentTypeId = types.body.data.find((t) => t.name === documentName)!.id;

  // Everything in lending, and the platform permissions that reach beyond a branch.
  roleCode = letters('BRANCH');
  const role = await admin.post<{ approvalId: string }>(`${V1}/roles`, {
    code: roleCode,
    name: `Branch staff ${roleCode}`,
    permissions: [
      ...Object.keys(LENDING_PERMISSION_CATALOGUE),
      'approvals:approve',
      'approvals:read',
      'audit:read',
      'users:read',
      'users:create',
      'users:update',
      'roles:read',
      'roles:update',
      'reference-data:manage',
      'settings:manage',
      'compliance:read',
    ],
  });
  expect(role.status, JSON.stringify(role.body.error)).toBe(202);
  const useradmin = await api.as('useradmin');
  const decided = await useradmin.post(`${V1}/approvals/${role.body.data.approvalId}/approve`, { comment: 'Checked' });
  if (decided.status !== 200) await approve(role.body.data.approvalId);

  bole = await newParty('ADD01');
  piassa = await newParty('ADD02');
  bahirDar = await newParty('BHD01');

  ({ client: officer, id: officerId } = await newStaff([{ kind: 'BRANCH', code: 'ADD01' }]));
  ({ client: manager } = await newStaff([{ kind: 'DISTRICT', code: 'AA' }]));
}, 240_000);

afterAll(async () => {
  // Other specs' borrowers need not send this one.
  const types = await admin.get<Array<Record<string, unknown>>>(`${L}/document-types`);
  const type = types.body.data.find((t) => t['id'] === documentTypeId);
  if (!type) return;
  const { name, description, requiresExpiry, sortOrder, version } = type;
  await makeAndCheckPatch(`${L}/document-types/${documentTypeId}`, {
    name,
    description,
    requiresExpiry,
    sortOrder,
    version,
    status: 'INACTIVE',
  });
});

describe('a borrower’s branch', () => {
  it('is shown to staff, and is the one staff set', async () => {
    const one = await admin.get<{ branch: { code: string; name: string; district: string; source: string } }>(
      `${L}/borrowers/${bole.id}`,
    );
    expect(one.body.data.branch).toEqual({ code: 'ADD01', name: 'Bole Branch', district: 'AA', source: 'STAFF' });
    const list = await admin.get<Array<{ id: string; branchCode: string }>>(`${L}/borrowers?q=${piassa.phone}`);
    expect(list.body.data[0]).toMatchObject({ id: piassa.id, branchCode: 'ADD02' });
  });

  it('is the one core banking names until then, learned at sign-in', async () => {
    const party = { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, ip: freshIp(), session: '' } as Party;
    await borrowerCall(party)('POST', '/auth/test-login', { phone: party.phone });
    await expect
      .poll(async () => {
        const found = await admin.get<Array<{ branchCode: string | null }>>(`${L}/borrowers?q=${party.phone}`);
        return found.body.data[0]?.branchCode ?? null;
      }, { timeout: 15_000 })
      .toMatch(/^(ADD01|ADD02|BHD01|HAW01)$/);
  });

  it.each([
    ['one that is not on the list', { branchCode: 'NOWHERE' }, 400],
    ['something that is not a code', { branchCode: "A'; DROP TABLE" }, 400],
  ])('cannot be %s', async (_name, body, status) => {
    expect((await admin.put(`${L}/borrowers/${bole.id}/branch`, body)).status).toBe(status);
  });

  it('that core banking names by its number gets the code of the list, and staff of that branch see the borrower', async () => {
    const number = String(1000 + Math.floor(Math.random() * 9000));
    const code = `ET001${number}`;
    const added = await admin.post(`${V1}/reference-data/types/branches/items`, {
      code,
      label: `Branch ${code}`,
      parentCode: 'AA',
      attributes: { city: 'Addis Ababa', kind: 'BRANCH' },
    });
    expect(added.status, JSON.stringify(added.body.error)).toBe(201);

    const party = { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, ip: freshIp(), session: '' } as Party;
    await borrowerCall(party)('POST', '/auth/test-login', { phone: party.phone });
    const { client } = await newStaff([{ kind: 'BRANCH', code }]);
    const branchOf = async (as: ApiClient) => {
      const found = await as.get<Array<{ branchCode: string | null }>>(`${L}/borrowers?q=${party.phone}`);
      expect(found.status, JSON.stringify(found.body.error)).toBe(200);
      return found.body.data[0]?.branchCode;
    };
    await expect.poll(() => branchOf(admin), { timeout: 15_000 }).toMatch(/^[A-Z]/);

    // As core banking wrote it before the list was matched: 132 for ET0010132.
    const borrowers = api.app.get(PrismaService).client.borrower;
    const phoneNumber = `251${party.phone.slice(1)}`;
    await borrowers.update({ where: { phoneNumber }, data: { branchCode: number, branchSource: 'CBS' } });
    expect(await branchOf(admin)).toBe(number);
    expect(await branchOf(client)).toBeUndefined();

    const banking = api.app.get(BorrowerBanking, { strict: false });
    expect(await banking.matchBranchesToList()).toBe(1);
    expect(await branchOf(admin)).toBe(code);
    expect(await branchOf(client)).toBe(code);
    expect(await branchOf(officer)).toBeUndefined();

    // A branch staff chose is left alone, and so is everything already matched.
    await borrowers.update({ where: { phoneNumber }, data: { branchCode: number, branchSource: 'STAFF' } });
    expect(await banking.matchBranchesToList()).toBe(0);
    expect(await branchOf(admin)).toBe(number);
  });

  it('is not changed by staff of some branches', async () => {
    expect((await officer.put(`${L}/borrowers/${bole.id}/branch`, { branchCode: 'ADD02' })).status).toBe(403);
    expect((await officer.put(`${L}/borrowers/${bahirDar.id}/branch`, { branchCode: 'ADD01' })).status).toBe(403);
  });
});

describe('a branch officer', () => {
  it('knows which branch they work for', async () => {
    const me = await officer.get<{ units: unknown[] }>(`${L}/staff-scopes/me`);
    expect(me.body.data.units).toEqual([{ kind: 'BRANCH', code: 'ADD01', name: 'Bole Branch' }]);
  });

  it.each([
    ['borrowers', 'borrowers', (p: Party) => p.id],
    ['loans', 'loans', (p: Party) => p.loanId],
    ['applications', 'applications', (p: Party) => p.applicationId],
  ])('lists the %s of their branch only', async (_name, path, idOf) => {
    const of = async (client: ApiClient, party: Party) => {
      const reply = await client.get<Array<{ id: string }>>(`${L}/${path}?q=${party.phone}&pageSize=100`);
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      return reply.body.data.some((r) => r.id === idOf(party));
    };
    expect(await Promise.all([bole, piassa, bahirDar].map((p) => of(admin, p)))).toEqual([true, true, true]);
    expect(await Promise.all([bole, piassa, bahirDar].map((p) => of(officer, p)))).toEqual([true, false, false]);
    expect(await Promise.all([bole, piassa, bahirDar].map((p) => of(manager, p)))).toEqual([true, true, false]);
  });

  it('reads everything about a borrower of their branch', async () => {
    for (const path of [
      `borrowers/${bole.id}`,
      `borrowers/${bole.id}/offers`,
      `loans/${bole.loanId}`,
      `loans/${bole.loanId}/payment-date?date=${today}`,
      `applications/${bole.applicationId}`,
      `documents/${bole.documentId}`,
      `repayment-evidence/${bole.evidenceId}`,
    ]) {
      expect((await officer.get(`${L}/${path}`)).status, path).toBe(200);
    }
    const pdf = await officer.raw('GET', `${V1}/documents/lending-loans/${bole.loanId}/pdf`);
    expect(pdf.status).toBe(200);
  });

  it('cannot read another branch’s borrower, loan, application, receipt or document: it is not there', async () => {
    for (const party of [piassa, bahirDar]) {
      for (const path of [
        `${L}/borrowers/${party.id}`,
        `${L}/borrowers/${party.id}/offers`,
        `${L}/loans/${party.loanId}`,
        `${L}/loans/${party.loanId}/payment-date?date=${today}`,
        `${L}/applications/${party.applicationId}`,
        `${L}/repayment-evidence/${party.evidenceId}`,
        `${V1}/documents/lending-loans/${party.loanId}/pdf`,
        `${V1}/documents/lending-repayments/${party.repaymentId}/pdf`,
        `${L}/documents/${party.documentId}`,
        `${L}/documents/${party.documentId}/file`,
      ]) {
        const reply = await officer.raw('GET', path);
        expect(reply.status, path).toBe(404);
        // A refusal never says whose it is (the address itself is echoed).
        const text = (await reply.text()).split(path).join('');
        expect(mentions(text, party).filter((m) => !path.includes(m)), path).toEqual([]);
      }
    }
  });

  it('cannot act on another branch’s loan, application or document', async () => {
    const slip = { amount: '50', reference: ref('SLIP'), source: 'CASH', paidOn: today };
    for (const [method, path, body] of [
      ['post', `loans/${bahirDar.loanId}/repayments`, slip],
      ['post', `loans/${bahirDar.loanId}/write-off`, { reason: 'Not theirs to write off' }],
      ['post', `loans/${bahirDar.loanId}/refund`, { amount: '10', reference: ref('RF') }],
      ['post', `loans/${bahirDar.loanId}/repayment-evidence`, { file: { name: 'slip.pdf', content: PDF } }],
      ['post', `repayments/${bahirDar.repaymentId}/reverse`, { reason: 'Not theirs to reverse' }],
      ['post', `applications/${bahirDar.applicationId}/approve`, {}],
      ['post', `applications/${bahirDar.applicationId}/reject`, { reason: 'Not theirs to reject' }],
    ] as const) {
      const reply = await officer[method](`${L}/${path}`, body);
      expect(reply.status, `${path}: ${JSON.stringify(reply.body)}`).toBe(404);
    }
    const decision = await officer.post(`${L}/documents/${bahirDar.documentId}/decision`, { decision: 'APPROVE' });
    expect(decision.status).toBe(404);
    expect((await officer.patch(`${L}/borrowers/${bole.id}/status`, { status: 'BLOCKED', reason: 'For every provider' })).status).toBe(403);
    expect((await officer.post(`${L}/disbursements/process-queue`)).status).toBe(403);
  });
});

describe('reports and exports', () => {
  it('cover the officer’s branch only, and the district manager’s branches', async () => {
    const book = async (client: ApiClient) =>
      (
        await client.get<Array<{ activeLoans: number; cash: number | null; reserved: number | null }>>(
          `${L}/reports/portfolio?providerId=${providerId}`,
        )
      ).body.data[0]!;
    expect(await book(admin)).toMatchObject({ activeLoans: 3 });
    expect(await book(officer)).toMatchObject({ activeLoans: 1, cash: null, reserved: null });
    expect(await book(manager)).toMatchObject({ activeLoans: 2, cash: null, reserved: null });

    const lent = async (client: ApiClient) =>
      (await client.get<{ disbursed: { loans: number }; collected: { receipts: number } }>(
        `${L}/reports/overview?providerId=${providerId}&from=${today}&to=${today}`,
      )).body.data;
    expect(await lent(admin)).toMatchObject({ disbursed: { loans: 3 }, collected: { receipts: 3 } });
    expect(await lent(officer)).toMatchObject({ disbursed: { loans: 1 }, collected: { receipts: 1 } });
    expect(await lent(manager)).toMatchObject({ disbursed: { loans: 2 }, collected: { receipts: 2 } });
  });

  it('show the dashboard of the branch, without the provider’s fund', async () => {
    const home = async (client: ApiClient) =>
      (await client.get<{ totals: { loans: number; available: number | null }; fund: unknown; canSeeAccounting: boolean }>(
        `${L}/dashboard?providerId=${providerId}`,
      )).body.data;
    expect(await home(admin)).toMatchObject({ totals: { loans: 3 }, fund: { ledgerBalanced: true }, canSeeAccounting: true });
    expect(await home(officer)).toMatchObject({ totals: { loans: 1, available: null }, fund: null, canSeeAccounting: false });
  });

  it.each(['loans', 'repayments', 'disbursements', 'regulatory', 'borrower-aging', 'portfolio', 'aging', 'classification', 'collections', 'summary', 'products'])(
    'export %s, as CSV and Excel, with nothing of another branch',
    async (report) => {
      for (const format of ['csv', 'xlsx']) {
        const path = `${L}/reports/export?report=${report}&format=${format}&providerId=${providerId}&from=${today}&to=${today}`;
        const file = async (client: ApiClient) => {
          const reply = await client.get<{ content: string; encoding?: string }>(path);
          expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
          const bytes = Buffer.from(reply.body.data.content, 'base64');
          return format === 'xlsx' ? JSON.stringify(readXlsxRows(new Uint8Array(bytes))) : bytes.toString('utf8');
        };
        const [all, own, district] = await Promise.all([file(admin), file(officer), file(manager)]);
        expect(mentions(own, piassa), path).toEqual([]);
        expect(mentions(own, bahirDar), path).toEqual([]);
        expect(mentions(district, bahirDar), path).toEqual([]);
        if (['loans', 'repayments', 'disbursements', 'regulatory'].includes(report)) {
          expect(mentions(all, bahirDar).length, path).toBeGreaterThan(0);
          expect(mentions(own, bole).length, path).toBeGreaterThan(0);
          expect(mentions(district, piassa).length, path).toBeGreaterThan(0);
        }
      }
    },
  );

  it('narrow to one branch or district, never beyond the person’s own', async () => {
    const loansOf = async (client: ApiClient, unit: string) => {
      const reply = await client.get<{ rows: Array<{ loanNumber: string }> }>(
        `${L}/reports/loans?providerId=${providerId}&from=${today}&to=${today}&unit=${unit}`,
      );
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      return reply.body.data.rows.map((r) => r.loanNumber).sort();
    };
    expect(await loansOf(admin, 'BRANCH:ADD02')).toEqual([piassa.loanNumber]);
    expect(await loansOf(admin, 'DISTRICT:AA')).toEqual([bole.loanNumber, piassa.loanNumber].sort());
    expect(await loansOf(manager, 'BRANCH:ADD01')).toEqual([bole.loanNumber]);
    // Outside what they see: nothing, rather than the branch asked for.
    expect(await loansOf(manager, 'BRANCH:BHD01')).toEqual([]);
    expect(await loansOf(officer, 'DISTRICT:AA')).toEqual([bole.loanNumber]);

    const options = async (client: ApiClient) =>
      (await client.get<{ everyBranch: boolean; branches: Array<{ code: string }>; districts: Array<{ code: string }> }>(
        `${L}/reports/options`,
      )).body.data;
    const mine = await options(manager);
    expect(mine.everyBranch).toBe(false);
    expect(mine.branches.map((b) => b.code)).toEqual(expect.arrayContaining(['ADD01', 'ADD02']));
    expect(mine.branches.map((b) => b.code)).not.toContain('BHD01');
    expect(mine.districts.map((d) => d.code)).toEqual(['AA']);
    expect((await options(officer)).branches.map((b) => b.code)).toEqual(['ADD01']);
    expect((await options(admin)).everyBranch).toBe(true);

    expect((await admin.get(`${L}/reports/loans?unit=NOT-A-UNIT`)).status).toBe(400);
    // What has no branch cannot be cut down to one.
    expect((await admin.get(`${L}/reports/export?report=income&unit=BRANCH:ADD01`)).status).toBe(400);
  });

  it.each(['income', 'fund-utilization'])('of %s, drawn from a provider’s accounts, are not for staff of some branches', async (report) => {
    const range = `providerId=${providerId}&from=${today}&to=${today}`;
    expect((await officer.get(`${L}/reports/${report}?${range}`)).status).toBe(403);
    expect((await officer.get(`${L}/reports/export?report=${report}&${range}`)).status).toBe(403);
    expect((await admin.get(`${L}/reports/${report}?${range}`)).status).toBe(200);
  });
});

describe('every other staff screen', () => {
  const contract = JSON.parse(readFileSync('../contracts/openapi.json', 'utf8')) as {
    paths: Record<string, { get?: unknown }>;
  };
  const screens = Object.entries(contract.paths)
    .filter(([path, operations]) => path.startsWith(`${L}/`) && !path.startsWith(`${L}/app/`) && operations.get)
    .map(([path]) => path);

  it('is in the contract this test walks', () => {
    expect(screens.length).toBeGreaterThan(50);
  });

  it('shows nothing of another branch, whatever it is asked', async () => {
    const seenByAdmin: string[] = [];
    const ids: Record<string, string> = { providerId, userId: officerId, id: providerId };
    for (const template of screens) {
      const path = template.replace(/\{(\w+)\}/g, (_m, name: string) => ids[name] ?? providerId);
      const query = `?providerId=${providerId}&from=${today}&to=${today}&date=${today}&asOf=${today}&page=1&pageSize=100&report=loans&userIds=${officerId}`;
      const url = path + query + (path.endsWith('/documents') ? '&status=ALL' : '');
      const own = await officer.raw('GET', url);
      const text = await own.text();
      expect(own.status, `${path}: ${text.slice(0, 300)}`).toBeLessThan(500);
      expect(mentions(text, bahirDar), path).toEqual([]);
      expect(mentions(text, piassa), path).toEqual([]);
      const all = await (await admin.raw('GET', url)).text();
      if (mentions(all, bahirDar).length) seenByAdmin.push(template.replace(`${L}/`, ''));
    }
    // The walk means something: the same screens show the other branch to staff of every branch.
    for (const screen of [
      'borrowers',
      'loans',
      'applications',
      'disbursements',
      'documents',
      'repayments',
      'notifications/logs',
      'reports/disbursements',
      'reports/regulatory',
      'accounting/journals',
    ]) {
      expect(seenByAdmin, screen).toContain(screen);
    }
  }, 120_000);

  it.each([
    `accounting/providers`,
    `accounting/journals?providerId=:p&from=${today}&to=${today}`,
    `accounting/trial-balance?providerId=:p&asOf=${today}`,
    `accounting/verification?providerId=:p`,
    `accounting/transfers/positions?providerId=:p`,
    `eligibility-lists?providerId=:p`,
    `credit-scoring/:p`,
    `campaigns`,
  ])('that is kept per provider is refused: %s', async (path) => {
    const url = `${L}/${path.replace(':p', providerId)}`;
    expect((await admin.get(url)).status, url).toBe(200);
    expect((await officer.get(url)).status, url).toBe(403);
  });

  it('that covers the whole bank is refused, whatever their role grants', async () => {
    expect((await officer.get(`${V1}/audit-logs`)).status).toBe(403);
    // Other people's accounts: only those of their branch, and their own.
    const placed = async (branchCode: string) => {
      const phoneNumber = uniquePhone();
      const created = await admin.post<{ id: string }>(
        `${V1}/users`,
        { phoneNumber, email: `${unique('placed.')}@example.com`, fullName: 'Placed Staff', password: FIRST_PASSWORD, roles: ['USER'], branchCode },
        { 'idempotency-key': crypto.randomUUID() },
      );
      expect(created.status, JSON.stringify(created.body.error)).toBe(201);
      return { id: created.body.data.id, phoneNumber };
    };
    const inBole = await placed('ADD01');
    const inHawassa = await placed('HAW01');
    const listed = await officer.get<Array<{ id: string; branchCode: string | null }>>(`${V1}/users?pageSize=100`);
    expect(listed.status).toBe(200);
    expect(listed.body.data.every((u) => u.id === officerId || u.branchCode === 'ADD01')).toBe(true);
    const find = async (phone: string) =>
      (await officer.get<Array<{ id: string }>>(`${V1}/users?search=${phone}`)).body.data.map((u) => u.id);
    expect(await find(inBole.phoneNumber)).toEqual([inBole.id]);
    expect(await find(inHawassa.phoneNumber)).toEqual([]);
    expect((await officer.get(`${V1}/users/${inBole.id}`)).status).toBe(200);
    expect((await officer.get(`${V1}/users/${inHawassa.id}`)).status).toBe(403);
    expect((await officer.get(`${V1}/users/${officerId}`)).status).toBe(200);
    // Staff of every branch still read every account.
    expect(await (async () => (await admin.get<Array<{ id: string }>>(`${V1}/users?search=${inHawassa.phoneNumber}`)).body.data.map((u) => u.id))()).toEqual([inHawassa.id]);
    const user = {
      phoneNumber: uniquePhone(),
      email: `${unique('x')}@example.com`,
      fullName: 'No One',
      password: FIRST_PASSWORD,
      roles: [roleCode],
    };
    expect(
      (await officer.post(`${V1}/users`, user, { 'idempotency-key': crypto.randomUUID() })).status,
    ).toBe(403);
    expect((await officer.put(`${L}/staff-scopes/${officerId}/units`, { units: [] })).status).toBe(
      403,
    );
    expect((await officer.put(`${L}/staff-scopes/${officerId}`, { providerId: null })).status).toBe(
      403,
    );
    expect(
      (
        await officer.post(`${V1}/reference-data/types/branches/items`, {
          code: 'NEW01',
          label: 'New',
        })
      ).status,
    ).toBe(403);
  });

  it('cannot set up what applies to every branch', async () => {
    const reply = await officer.post(`${L}/products`, { providerId, code: 'NOPE', name: 'Not theirs', minAmount: '1', maxAmount: '2' });
    expect([400, 403]).toContain(reply.status);
    expect((await officer.post(`${L}/accounting/capital`, { providerId, direction: 'INJECT', amount: '1', reference: ref('CAP') })).status).toBe(403);
    expect((await officer.post(`${L}/accounting/accruals`)).status).toBe(403);
  });
});

describe('approvals', () => {
  const inbox = async (client: ApiClient) =>
    (await client.get<Array<{ id: string }>>(`${V1}/approvals?box=inbox&pageSize=100`)).body.data.map((r) => r.id);

  it('about a loan are seen and decided by staff of its branch and district only', async () => {
    for (const party of [bole, piassa, bahirDar]) {
      const asked = await admin.post<{ approvalId: string }>(`${L}/loans/${party.loanId}/repayments`, {
        amount: '25',
        reference: ref('SLIP'),
        source: 'CASH',
        paidOn: today,
      });
      expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
      party.writeOffId = asked.body.data.approvalId;
    }
    const seen = async (client: ApiClient) => {
      const ids = await inbox(client);
      return [bole, piassa, bahirDar].map((p) => ids.includes(p.writeOffId));
    };
    expect(await seen(approver)).toEqual([true, true, true]);
    expect(await seen(manager)).toEqual([true, true, false]);
    expect(await seen(officer)).toEqual([true, false, false]);

    const everything = await officer.raw('GET', `${V1}/approvals?box=all&pageSize=100`);
    const text = await everything.text();
    expect(mentions(text, piassa)).toEqual([]);
    expect(mentions(text, bahirDar)).toEqual([]);

    for (const party of [piassa, bahirDar]) {
      expect((await officer.get(`${V1}/approvals/${party.writeOffId}`)).status).toBe(404);
      expect((await officer.post(`${V1}/approvals/${party.writeOffId}/approve`, { comment: 'Mine?' })).status).toBe(404);
      expect((await officer.post(`${V1}/approvals/${party.writeOffId}/reject`, { comment: 'Mine?' })).status).toBe(404);
    }
    await approve(bole.writeOffId, officer);
    await approve(piassa.writeOffId, manager);
    await approve(bahirDar.writeOffId);
  });

  it('about no branch (a product, capital) are for staff of every branch', async () => {
    const asked = await admin.post<{ approvalId: string }>(`${L}/accounting/capital`, {
      providerId,
      direction: 'INJECT',
      amount: '1000.00',
      reference: ref('CAP'),
    });
    const id = asked.body.data.approvalId;
    expect(await inbox(manager)).not.toContain(id);
    expect((await manager.get(`${V1}/approvals/${id}`)).status).toBe(404);
    await approve(id);
  });

  it('are announced to the checkers who may see them only', async () => {
    const asked = await admin.post<{ approvalId: string }>(`${L}/loans/${bahirDar.loanId}/repayments`, {
      amount: '20',
      reference: ref('SLIP'),
      source: 'CASH',
      paidOn: today,
    });
    const told = async (client: ApiClient) =>
      (await (await client.raw('GET', `${V1}/notifications?pageSize=50`)).text()).includes(asked.body.data.approvalId);
    await expect.poll(() => told(approver), { timeout: 10_000 }).toBe(true);
    expect(await told(officer)).toBe(false);
    await approve(asked.body.data.approvalId);
  });

  it('can be asked for by an officer for their own branch, and are decided by another person', async () => {
    const asked = await officer.post<{ approvalId: string }>(`${L}/loans/${bole.loanId}/repayments`, {
      amount: '30',
      reference: ref('SLIP'),
      source: 'CASH',
      paidOn: today,
    });
    expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
    await approve(asked.body.data.approvalId, manager);
  });
});

describe('an account created in a branch', () => {
  const scopeOf = async (id: string) =>
    (await admin.get<{ units: Array<{ kind: string; code: string }> }>(`${L}/staff-scopes/${id}`)).body.data.units.map(
      (u) => `${u.kind}:${u.code}`,
    );
  const create = async (roles: string[], branchCode?: string) => {
    const phoneNumber = uniquePhone();
    const created = await admin.post<{ id: string; version: number }>(
      `${V1}/users`,
      { phoneNumber, email: `${unique('made.')}@example.com`, fullName: 'Made In A Branch', password: FIRST_PASSWORD, roles, branchCode },
      { 'idempotency-key': crypto.randomUUID() },
    );
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    return { ...created.body.data, phoneNumber };
  };
  const found = async (client: ApiClient, list: string, q: string) => {
    const reply = await client.get<Array<{ id: string }>>(`${L}/${list}?q=${encodeURIComponent(q)}&pageSize=5`);
    expect(reply.status, `${list} ${q}`).toBe(200);
    return reply.body.data.map((row) => row.id);
  };

  it.each(['LOAN_OFFICER', 'BRANCH_MANAGER'])('works for that branch at once as %s: quick search finds its borrowers and loans, and no others', async (role) => {
    const made = await create([role], 'ADD01');
    expect(await scopeOf(made.id)).toEqual(['BRANCH:ADD01']);
    const client = await api.signInFirstTime(made.phoneNumber, FIRST_PASSWORD, NEW_PASSWORD);
    // Quick search (Ctrl+K) asks these three lists.
    expect(await found(client, 'borrowers', bole.phone)).toEqual([bole.id]);
    expect(await found(client, 'loans', bole.loanNumber)).toEqual([bole.loanId]);
    expect(await found(client, 'loans', bole.phone)).toContain(bole.loanId);
    expect(await found(client, 'applications', bole.applicationNo)).toEqual([bole.applicationId]);
    for (const other of [piassa, bahirDar]) {
      expect(await found(client, 'borrowers', other.phone)).toEqual([]);
      for (const q of [other.phone, other.loanNumber]) expect(await found(client, 'loans', q)).toEqual([]);
      for (const q of [other.phone, other.applicationNo]) expect(await found(client, 'applications', q)).toEqual([]);
    }
  });

  it('finds no borrower or loan in a role without lending rights', async () => {
    const made = await create(['USER'], 'ADD01');
    expect(await scopeOf(made.id)).toEqual(['BRANCH:ADD01']);
    const client = await api.signInFirstTime(made.phoneNumber, FIRST_PASSWORD, NEW_PASSWORD);
    for (const list of ['borrowers', 'loans', 'applications']) {
      expect((await client.get(`${L}/${list}?q=${bole.phone}`)).status).toBe(403);
    }
  });

  it('sees every branch without one, or in a role that covers the whole bank', async () => {
    expect(await scopeOf((await create(['LOAN_OFFICER'])).id)).toEqual([]);
    expect(await scopeOf((await create(['ADMIN'], 'ADD01')).id)).toEqual([]);
  });

  it('takes its limit along when it moves, and keeps what Lending staff set', async () => {
    const made = await create(['USER'], 'ADD01');
    const move = async (branchCode: string) => {
      const { version } = (await admin.get<{ version: number }>(`${V1}/users/${made.id}`)).body.data;
      const moved = await admin.patch<{ approvalId?: string }>(`${V1}/users/${made.id}`, { version, branchCode });
      expect([200, 202], JSON.stringify(moved.body.error)).toContain(moved.status);
      if (moved.status === 202) {
        const checker = await api.as('useradmin');
        const decided = await checker.post<{ status: string }>(`${V1}/approvals/${moved.body.data.approvalId}/approve`, {});
        expect(decided.body.data.status, JSON.stringify(decided.body)).toBe('APPROVED');
      }
    };
    await move('BHD01');
    expect(await scopeOf(made.id)).toEqual(['BRANCH:BHD01']);
    await admin.put(`${L}/staff-scopes/${made.id}/units`, { units: [] });
    await move('HAW01');
    expect(await scopeOf(made.id)).toEqual([]);
  });

  it('is not listed among all borrowers for part of a loan number', async () => {
    // "LN-0" was read as the phone number 251, which every borrower has.
    const all = await admin.get<unknown[]>(`${L}/borrowers?q=LN-0`);
    expect(all.body.data).toEqual([]);
  });
});

describe('when things move', () => {
  it('a borrower moved to another branch is seen there, and no longer here', async () => {
    const readable = async (client: ApiClient) => (await client.get(`${L}/loans/${piassa.loanId}`)).status;
    expect(await readable(officer)).toBe(404);
    await admin.put(`${L}/borrowers/${piassa.id}/branch`, { branchCode: 'ADD01' });
    expect(await readable(officer)).toBe(200);
    await admin.put(`${L}/borrowers/${piassa.id}/branch`, { branchCode: 'BHD01' });
    expect(await readable(officer)).toBe(404);
    expect(await readable(manager)).toBe(404);
    await admin.put(`${L}/borrowers/${piassa.id}/branch`, { branchCode: 'ADD02' });
    expect(await readable(manager)).toBe(200);
  });

  it('a borrower handed back to core banking takes its branch at once, not at the next sign-in', async () => {
    try {
      const handedBack = await admin.put(`${L}/borrowers/${piassa.id}/branch`, { branchCode: null });
      expect(handedBack.status, JSON.stringify(handedBack.body.error)).toBe(200);
      const one = await admin.get<{ branch: { code: string; source: string } | null }>(`${L}/borrowers/${piassa.id}`);
      expect(one.body.data.branch).toMatchObject({ code: expect.stringMatching(/^(ADD01|ADD02|BHD01|HAW01)$/), source: 'CBS' });
      // Seen by the staff of that branch (the manager has the Addis Ababa district: ADD01 and ADD02), and by staff of every branch.
      const inDistrict = ['ADD01', 'ADD02'].includes(one.body.data.branch!.code);
      expect((await manager.get(`${L}/loans/${piassa.loanId}`)).status).toBe(inDistrict ? 200 : 404);
      expect((await admin.get(`${L}/loans/${piassa.loanId}`)).status).toBe(200);
    } finally {
      await admin.put(`${L}/borrowers/${piassa.id}/branch`, { branchCode: 'ADD02' });
    }
  });

  it('an officer moved to another branch is signed out, and sees that branch from then on', async () => {
    const moved = await newStaff([{ kind: 'BRANCH', code: 'ADD01' }]);
    expect((await moved.client.get(`${L}/loans/${bole.loanId}`)).status).toBe(200);
    await admin.put(`${L}/staff-scopes/${moved.id}/units`, { units: [{ kind: 'BRANCH', code: 'BHD01' }] });
    expect((await moved.client.get(`${L}/loans/${bole.loanId}`)).status).toBe(401);
    const again = await api.as(moved.username, NEW_PASSWORD);
    expect((await again.get(`${L}/loans/${bole.loanId}`)).status).toBe(404);
    expect((await again.get(`${L}/loans/${bahirDar.loanId}`)).status).toBe(200);
  });

  it('an officer of one provider in one branch sees what is both', async () => {
    const other = letters('OT');
    await makeAndCheck(`${L}/providers`, { code: other, name: `Other Lender ${other}` });
    const providers = await admin.get<Array<{ id: string; code: string }>>(`${L}/providers`);
    const otherId = providers.body.data.find((p) => p.code === other)!.id;
    const both = await newStaff([{ kind: 'BRANCH', code: 'ADD01' }], providerId);
    expect((await both.client.get(`${L}/loans/${bole.loanId}`)).status).toBe(200);
    expect((await both.client.get(`${L}/loans/${piassa.loanId}`)).status).toBe(404);
    const elsewhere = await newStaff([{ kind: 'BRANCH', code: 'ADD01' }], otherId);
    expect((await elsewhere.client.get(`${L}/loans/${bole.loanId}`)).status).toBe(404);
  });

  it('units that do not exist, and people who cannot be confined, are refused', async () => {
    const units = [{ kind: 'BRANCH', code: 'NOWHERE' }];
    expect((await admin.put(`${L}/staff-scopes/${officerId}/units`, { units })).status).toBe(400);
    const me = await admin.get<{ id: string }>(`${V1}/users/me`);
    const self = await admin.put(`${L}/staff-scopes/${me.body.data.id}/units`, { units: [{ kind: 'BRANCH', code: 'ADD01' }] });
    expect(self.status).toBe(400);
  });
});
