import { inflateRawSync } from 'node:zlib';
import { readCsvRows } from '#modules/lending/domain/data-provisioning.js';
import { dayFromInstant, dayToIso } from '#modules/lending/domain/business-date.js';
import { readXlsxRows } from '#modules/lending/kernel/infrastructure/xlsx-reader.js';
import { NBE_RETURN_COLUMNS } from '#modules/lending/reports/domain/nbe-return.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// Reports and the dashboard through the API: every report answers in JSON for
// the console and as an audited CSV or Excel export, several of them as one
// workbook; ranges, sorts and units are checked, and people without the
// reports right are refused. A provider of its own, with one borrower who has
// a loan and a receipt, gives the figures something to add up.

const api = useApi();
const L = '/api/v1/lending';
const SESSION = 'x-lending-borrower-session';
const PDF = Buffer.from('%PDF-1.4\n% e2e receipt\n%%EOF\n').toString('base64');
const today = dayToIso(dayFromInstant(new Date()));
const letters = (prefix: string) => unique(prefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');

let admin: ApiClient;
let approver: ApiClient;
let providerId = '';
let scope = '';
const borrower = { phone: '', ip: freshIp(), session: '', account: '', loanId: '', loanNumber: '', receiptNo: '' };

const REPORTS = [
  'summary',
  'loans',
  'disbursements',
  'repayments',
  'collections',
  'fund-utilization',
  'classification',
  'aging',
  'borrower-aging',
  'regulatory',
  'portfolio',
  'income',
  'products',
];

async function makeAndCheck(path: string, body: unknown) {
  const reply = await admin.post<{ approvalId: string }>(path, body);
  // A product is saved as a draft at once; its activation is what a checker approves.
  if (path === '/api/v1/lending/products') {
    expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(201);
    return;
  }
  expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(202);
  const decided = await approver.post<{ status: string }>(`/api/v1/approvals/${reply.body.data.approvalId}/approve`, {
    comment: 'Checked',
  });
  expect(decided.status, JSON.stringify(decided.body)).toBe(200);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<ApiReply<T>> {
  const reply = await api.call<T>(method, `${L}/app${path}`, {
    body,
    clientIp: borrower.ip,
    headers: borrower.session ? { [SESSION]: borrower.session } : {},
  });
  const issued = reply.body?.meta?.borrowerSession;
  if (issued) borrower.session = issued.token;
  return reply;
}

/** One entry of a zip (an .xlsx), as text. */
function part(zip: Buffer, name: string): string {
  const at = zip.indexOf(Buffer.from(name, 'utf8'));
  const size = zip.readUInt32LE(at - 30 + 18);
  const from = at + Buffer.byteLength(name);
  return inflateRawSync(zip.subarray(from, from + size)).toString('utf8');
}

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = letters('RP');
  await makeAndCheck(`${L}/providers`, { code, name: `Report Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>(`${L}/providers`);
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  scope = `providerId=${providerId}&from=${today}&to=${today}`;
  await makeAndCheck(`${L}/accounting/capital`, { providerId, direction: 'INJECT', amount: '500000.00', reference: ref('CAP') });
  await makeAndCheck(`${L}/products`, {
    providerId,
    code: `${code}W`.slice(-20),
    name: `Working capital ${code}`,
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
  });
  const products = await admin.get<Array<{ id: string; name: string }>>(`${L}/products`);
  const productId = products.body.data.find((p) => p.name === `Working capital ${code}`)!.id;
  await makeAndCheck(`${L}/products/${productId}/status`, { status: 'ACTIVE' });

  borrower.phone = `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  await call('POST', '/auth/test-login', { phone: borrower.phone });
  let accounts = await call<Array<{ accountNumber: string }>>('GET', '/accounts');
  if (accounts.body.data.length === 0) {
    await call('POST', '/accounts/refresh');
    accounts = await call('GET', '/accounts');
  }
  borrower.account = accounts.body.data[0]!.accountNumber;
  await satisfyBankDocuments((method, path, body) => call(method, path.replace(`${L}/app`, ''), body), admin);
  const lent = await call<{ loanId: string }>('POST', '/applications', {
    productId,
    amount: '10000',
    accountNumber: borrower.account,
  });
  expect(lent.status, JSON.stringify(lent.body.error)).toBe(200);
  borrower.loanId = lent.body.data.loanId;
  const loan = await admin.get<{ view: { loanNumber: string; status: string } }>(`${L}/loans/${borrower.loanId}`);
  expect(loan.body.data.view.status).toBe('ACTIVE');
  borrower.loanNumber = loan.body.data.view.loanNumber;

  const evidence = await admin.post<{ id: string }>(`${L}/loans/${borrower.loanId}/repayment-evidence`, {
    file: { name: 'slip.pdf', content: PDF },
  });
  expect(evidence.status, JSON.stringify(evidence.body.error)).toBeLessThan(300);
  await makeAndCheck(`${L}/loans/${borrower.loanId}/repayments`, {
    amount: '700',
    reference: ref('SLIP'),
    source: 'CASH',
    paidOn: today,
    evidenceId: evidence.body.data.id,
  });
  const paid = await admin.get<{ repayments: Array<{ receiptNo: string }> }>(`${L}/loans/${borrower.loanId}`);
  borrower.receiptNo = paid.body.data.repayments[0]!.receiptNo;
}, 240_000);

describe('the dashboard', () => {
  it('shows the book, money moved and the fortnight chart', async () => {
    const reply = await admin.get<{
      businessDate: string;
      movement: { chart: unknown[] };
      statuses: Array<{ key: string }>;
      fund: { ledgerBalanced: boolean } | null;
      canSeeReports: boolean;
    }>(`${L}/dashboard`);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.movement.chart).toHaveLength(14);
    expect(reply.body.data.statuses.map((s) => s.key)).toContain('PAST_DUE');
    expect(reply.body.data.fund?.ledgerBalanced).toBe(true);
    expect(reply.body.data.canSeeReports).toBe(true);
  });
});

describe('reports', () => {
  it('answers every report tab', async () => {
    const range = 'from=2026-01-01&to=2026-12-31';
    for (const path of [
      'options',
      'summary?' + range,
      'overview?' + range,
      'loans?' + range,
      'disbursements?' + range,
      'repayments?' + range,
      'portfolio',
      'aging',
      'borrower-aging?class=PASS',
      'collections?' + range,
      'income?' + range,
      'fund-utilization?' + range,
      'regulatory?' + range,
      'products',
    ]) {
      const reply = await admin.get(`${L}/reports/${path}`);
      expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(200);
    }
  });

  it('starts its periods from the business date and the first loan', async () => {
    const reply = await admin.get<{ businessDate: string; firstDay: string | null; providers: Array<{ id: string }> }>(
      `${L}/reports/options`,
    );
    expect(reply.body.data.businessDate).toBe(today);
    expect(reply.body.data.firstDay! <= today).toBe(true);
    expect(reply.body.data.providers.map((p) => p.id)).toContain(providerId);
  });

  it('heads every report with what was lent and received, and the book today', async () => {
    const reply = await admin.get<{
      disbursed: { amount: number; loans: number; borrowers: number };
      collected: { amount: number; receipts: number };
      book: { outstanding: { loans: number; principal: number }; overdue: { loans: number }; npl: { loans: number } };
    }>(`${L}/reports/summary?${scope}`);
    expect(reply.body.data).toMatchObject({
      disbursed: { amount: 1_000_000, loans: 1, borrowers: 1 },
      collected: { amount: 70_000, receipts: 1 },
      book: { outstanding: { loans: 1 }, overdue: { loans: 0 }, npl: { loans: 0 } },
    });
  });

  it('lists the loan with what it owes and where it stands, found by number, phone or account', async () => {
    type Loans = {
      rows: Array<{ loanNumber: string; standing: string; principalAmount: number; principal: number; totalOutstanding: number; account: string }>;
      total: number;
      totals: { loans: number; principalAmount: number; principal: number; totalOutstanding: number };
    };
    const loans = async (extra = '') => {
      const reply = await admin.get<Loans>(`${L}/reports/loans?${scope}${extra}`);
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      return reply.body.data;
    };
    const all = await loans();
    expect(all.rows).toHaveLength(1);
    const [row] = all.rows;
    expect(row).toMatchObject({ loanNumber: borrower.loanNumber, standing: 'CURRENT', principalAmount: 1_000_000, account: borrower.account });
    expect(all.totals).toMatchObject({ loans: 1, principalAmount: 1_000_000, principal: row!.principal, totalOutstanding: row!.totalOutstanding });

    for (const q of [borrower.loanNumber, borrower.phone, `251${borrower.phone.slice(1)}`, borrower.account]) {
      expect((await loans(`&q=${encodeURIComponent(q)}`)).total, q).toBe(1);
    }
    expect((await loans('&q=nobody-at-all')).total).toBe(0);
    // The Loans page's search ("Loan number, borrower or account") finds it the same ways.
    for (const q of [borrower.loanNumber, borrower.phone, borrower.account]) {
      const reply = await admin.get<Array<{ loanNumber: string }>>(`${L}/loans?q=${encodeURIComponent(q)}&pageSize=100`);
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      expect(reply.body.data.map((l) => l.loanNumber), q).toContain(borrower.loanNumber);
    }
    // And the Borrowers page ("Name, phone or account").
    for (const q of [borrower.phone, borrower.account]) {
      const reply = await admin.get<Array<{ phoneNumber: string }>>(`${L}/borrowers?q=${encodeURIComponent(q)}&pageSize=100`);
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      expect(reply.body.data.length, q).toBeGreaterThan(0);
    }
    expect((await loans('&standing=CURRENT')).total).toBe(1);
    expect((await loans('&standing=OVERDUE')).total).toBe(0);
    expect((await loans('&sort=principal:asc')).total).toBe(1);
    expect((await admin.get(`${L}/reports/loans?${scope}&sort=nope:asc`)).status).toBe(400);
  });

  it('lists the receipt, split as it was applied, with totals over the period', async () => {
    type Repayments = {
      rows: Array<{ receiptNo: string; amount: number; principal: number; interest: number; fee: number; penalty: number; tax: number; excess: number; channel: string; status: string; loanNumber: string }>;
      totals: { receipts: number; amount: number; reversed: { receipts: number } };
    };
    const reply = await admin.get<Repayments>(`${L}/reports/repayments?${scope}`);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    const [row] = reply.body.data.rows;
    expect(row).toMatchObject({ receiptNo: borrower.receiptNo, amount: 70_000, channel: 'MANUAL', status: 'POSTED', loanNumber: borrower.loanNumber });
    expect(row!.principal + row!.interest + row!.fee + row!.penalty + row!.tax + row!.excess).toBe(70_000);
    expect(reply.body.data.totals).toMatchObject({ receipts: 1, amount: 70_000, reversed: { receipts: 0 } });
    expect((await admin.get<Repayments>(`${L}/reports/repayments?${scope}&channel=SUPERAPP`)).body.data.rows).toHaveLength(0);
    expect((await admin.get<Repayments>(`${L}/reports/repayments?${scope}&q=${borrower.receiptNo}`)).body.data.rows).toHaveLength(1);
  });

  it('shows each loan’s payout once, with what core banking credited', async () => {
    type Payouts = {
      rows: Array<{ loanNumber: string; outcome: string; status: string; attempts: number; principal: number; credited: number; creditAccount: string }>;
      totals: { loans: number; principal: number; credited: number; byOutcome: Record<string, { loans: number }> };
    };
    const reply = await admin.get<Payouts>(`${L}/reports/disbursements?${scope}`);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.rows).toEqual([
      expect.objectContaining({
        loanNumber: borrower.loanNumber,
        outcome: 'PAID_OUT',
        status: 'SUCCEEDED',
        attempts: 1,
        principal: 1_000_000,
        credited: 1_000_000,
        creditAccount: borrower.account,
      }),
    ]);
    expect(reply.body.data.totals).toMatchObject({ loans: 1, principal: 1_000_000, credited: 1_000_000, byOutcome: { PAID_OUT: { loans: 1 } } });
    expect((await admin.get<Payouts>(`${L}/reports/disbursements?${scope}&outcome=FAILED`)).body.data.rows).toHaveLength(0);
  });

  it('adds collections per provider and day next to the principal the ledger says is still owed', async () => {
    const [collections, loans] = await Promise.all([
      admin.get<{ rows: Array<{ date: string; providerId: string; amount: number; outstandingPrincipal: number; outstandingLoans: number }> }>(
        `${L}/reports/collections?${scope}`,
      ),
      admin.get<{ rows: Array<{ principal: number }> }>(`${L}/reports/loans?${scope}`),
    ]);
    expect(collections.status, JSON.stringify(collections.body.error)).toBe(200);
    expect(collections.body.data.rows).toEqual([
      expect.objectContaining({
        date: today,
        providerId,
        amount: 70_000,
        // The ledger's balance at the end of today is the loan's stored balance.
        outstandingPrincipal: loans.body.data.rows[0]!.principal,
        outstandingLoans: 1,
      }),
    ]);
  });

  it('pages the register and fills it from the loans disbursed in the period', async () => {
    const reply = await admin.get<{ rows: Array<{ loanNumber: string; loanCycle: number; facility: string }>; total: number }>(
      `${L}/reports/regulatory?${scope}&pageSize=5`,
    );
    expect(reply.status).toBe(200);
    expect(reply.body.data.rows).toEqual([expect.objectContaining({ loanNumber: borrower.loanNumber, loanCycle: 1, facility: 'WORKING_CAPITAL' })]);
  });

  it('exports the National Bank return in the regulator’s template', async () => {
    const reply = await admin.get<{ content: string }>(`${L}/reports/export?report=regulatory&${scope}`);
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    const [header, row] = readCsvRows(Buffer.from(reply.body.data.content, 'base64').toString('utf8').replace(/^\uFEFF/, ''));
    expect(header).toEqual(NBE_RETURN_COLUMNS.map((c) => c.header));
    const cell = (h: string) => row![header!.indexOf(h)];
    expect(cell('Loan Account Ref No')).toBe(borrower.loanNumber);
    expect(cell('Working Capital Loan')).toBe('10000.00');
    expect(cell('Personal Loan')).toBe('');
  });

  it('refuses a range that ends before it starts, or spans more than ten years', async () => {
    expect((await admin.get(`${L}/reports/collections?from=2026-05-01&to=2026-04-01`)).status).toBe(400);
    expect((await admin.get(`${L}/reports/collections?from=2010-01-01&to=2026-04-01`)).status).toBe(400);
  });

  it('exports every report as CSV', async () => {
    for (const report of REPORTS) {
      const reply = await admin.get<{ filename: string; contentType: string; content: string }>(
        `${L}/reports/export?report=${report}&from=2026-01-01&to=2026-12-31`,
      );
      expect(reply.status, `${report}: ${JSON.stringify(reply.body.error)}`).toBe(200);
      expect(reply.body.data.contentType).toMatch(/^text\/csv/);
      const csv = Buffer.from(reply.body.data.content, 'base64').toString('utf8');
      expect(csv.split('\r\n')[0]!.length).toBeGreaterThan(10);
    }
    expect((await admin.get(`${L}/reports/export?report=nope`)).status).toBe(400);
  });

  it('exports every report as an Excel workbook with the same rows as the CSV', async () => {
    for (const report of REPORTS) {
      const url = `${L}/reports/export?report=${report}&from=2026-01-01&to=2026-12-31`;
      const reply = await admin.get<{ filename: string; contentType: string; content: string }>(`${url}&format=xlsx`);
      expect(reply.status, `${report}: ${JSON.stringify(reply.body.error)}`).toBe(200);
      expect(reply.body.data.contentType).toContain('spreadsheetml.sheet');
      expect(reply.body.data.filename).toMatch(/^[\w.-]+\.xlsx$/);
      const sheet = readXlsxRows(Buffer.from(reply.body.data.content, 'base64'));
      const csv = await admin.get<{ content: string }>(url);
      const lines = readCsvRows(Buffer.from(csv.body.data.content, 'base64').toString('utf8').replace(/^\uFEFF/, ''));
      expect(sheet[0], report).toEqual(lines[0]);
      expect(sheet.length, report).toBe(lines.length);
    }
    expect((await admin.get(`${L}/reports/export?report=loans&format=pdf`)).status).toBe(400);
  });

  it('keeps the filters on screen in a one-report export', async () => {
    const lines = async (extra: string) => {
      const reply = await admin.get<{ content: string }>(`${L}/reports/export?report=loans&${scope}${extra}`);
      expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
      return readCsvRows(Buffer.from(reply.body.data.content, 'base64').toString('utf8').replace(/^\uFEFF/, ''));
    };
    // Header, the loan, the total.
    expect(await lines('&standing=CURRENT')).toHaveLength(3);
    expect(await lines('&standing=OVERDUE')).toHaveLength(2);
    expect((await admin.get(`${L}/reports/export?report=loans&${scope}&sort=nope`)).status).toBe(400);
  });

  it('puts several reports in one workbook, a sheet each, in report order', async () => {
    const reply = await admin.get<{ filename: string; content: string }>(
      `${L}/reports/workbook?reports=collections,summary,loans&${scope}`,
    );
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.filename).toBe(`reports_${today}_${today}.xlsx`);
    const zip = Buffer.from(reply.body.data.content, 'base64');
    expect([...part(zip, 'xl/workbook.xml').matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Summary',
      'Loans',
      'Collections',
    ]);
    expect(readXlsxRows(zip)[0]).toEqual(['Figure', 'Value']);
    expect(part(zip, 'xl/worksheets/sheet2.xml')).toContain(borrower.loanNumber);
    expect((await admin.get(`${L}/reports/workbook?reports=nope&${scope}`)).status).toBe(400);
    expect((await admin.get(`${L}/reports/workbook?reports=income&${scope}&unit=BRANCH:ADD01`)).status).toBe(400);
  });

  it('refuses staff without the reports right', async () => {
    const jdoe = await api.as('jdoe');
    expect((await jdoe.get(`${L}/reports/portfolio`)).status).toBe(403);
    expect((await jdoe.get(`${L}/reports/workbook?reports=loans`)).status).toBe(403);
    expect((await jdoe.get(`${L}/dashboard`)).status).toBe(403);
  });
});
