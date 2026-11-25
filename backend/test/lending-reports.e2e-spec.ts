import { readCsvRows } from '#modules/lending/domain/data-provisioning.js';
import { readXlsxRows } from '#modules/lending/kernel/infrastructure/xlsx-reader.js';
import { useApi, type ApiClient } from './support/api.js';

// Reports and the dashboard through the API: every report answers in JSON for
// the console and as an audited CSV export, ranges are checked, and people
// without the reports right are refused.

const api = useApi();
let admin: ApiClient;

beforeAll(async () => {
  admin = await api.as('admin');
});

const REPORTS = [
  'portfolio',
  'aging',
  'collections',
  'income',
  'disbursements',
  'classification',
  'borrower-aging',
  'fund-utilization',
  'regulatory',
  'receipts',
  'loans',
];

describe('the dashboard', () => {
  it('shows the book, money moved and the fortnight chart', async () => {
    const reply = await admin.get<{
      businessDate: string;
      chart?: unknown;
      movement: { chart: unknown[] };
      statuses: Array<{ key: string }>;
      fund: { ledgerBalanced: boolean } | null;
      canSeeReports: boolean;
    }>('/api/v1/lending/dashboard');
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
      'overview?' + range,
      'portfolio',
      'aging',
      'borrower-aging?class=PASS',
      'collections?' + range,
      'income?' + range,
      'disbursements?' + range,
      'fund-utilization?' + range,
      'regulatory?' + range,
      'products',
      'providers',
    ]) {
      const reply = await admin.get(`/api/v1/lending/reports/${path}`);
      expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(200);
    }
  });

  it('pages the register and fills it from the loans disbursed in the period', async () => {
    const reply = await admin.get<{ rows: Array<{ loanNumber: string; loanCycle: number }>; total: number; pageSize: number }>(
      '/api/v1/lending/reports/regulatory?from=2021-01-01&to=2030-12-31&pageSize=5',
    );
    expect(reply.status).toBe(200);
    expect(reply.body.data.rows.length).toBeLessThanOrEqual(5);
    if (reply.body.data.total > 0) expect(reply.body.data.rows[0]!.loanCycle).toBeGreaterThanOrEqual(1);
  });

  it('refuses a range that ends before it starts, or spans more than ten years', async () => {
    expect((await admin.get('/api/v1/lending/reports/collections?from=2026-05-01&to=2026-04-01')).status).toBe(400);
    expect((await admin.get('/api/v1/lending/reports/collections?from=2010-01-01&to=2026-04-01')).status).toBe(400);
  });

  it('exports every report as CSV', async () => {
    for (const report of REPORTS) {
      const reply = await admin.get<{ filename: string; contentType: string; content: string }>(
        `/api/v1/lending/reports/export?report=${report}&from=2026-01-01&to=2026-12-31`,
      );
      expect(reply.status, `${report}: ${JSON.stringify(reply.body.error)}`).toBe(200);
      expect(reply.body.data.contentType).toMatch(/^text\/csv/);
      const csv = Buffer.from(reply.body.data.content, 'base64').toString('utf8');
      expect(csv.split('\r\n')[0]!.length).toBeGreaterThan(10);
    }
    expect((await admin.get('/api/v1/lending/reports/export?report=nope')).status).toBe(400);
  });

  it('exports every report as an Excel workbook with the same rows as the CSV', async () => {
    for (const report of REPORTS) {
      const url = `/api/v1/lending/reports/export?report=${report}&from=2026-01-01&to=2026-12-31`;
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
    expect((await admin.get('/api/v1/lending/reports/export?report=loans&format=pdf')).status).toBe(400);
  });

  it('refuses staff without the reports right', async () => {
    const jdoe = await api.as('jdoe');
    expect((await jdoe.get('/api/v1/lending/reports/portfolio')).status).toBe(403);
    expect((await jdoe.get('/api/v1/lending/dashboard')).status).toBe(403);
  });
});
