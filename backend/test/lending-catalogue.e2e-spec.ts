import { unique, useApi, type ApiClient } from './support/api.js';

// The lending catalogue and books through the API: permission guards, maker–
// checker through AppCore's approval queue (admin makes, approver checks), the
// provider's chart of accounts, capital postings and ledger verification,
// taxes, products (draft → tiers → active → quote), document types and
// customer lists.

const api = useApi();

let admin: ApiClient;
let approver: ApiClient;
let jdoe: ApiClient;

interface Ticket {
  approvalId: string;
  status: string;
}

beforeAll(async () => {
  admin = await api.as('admin');
  approver = await api.as('approver');
  jdoe = await api.as('jdoe');
});

/** The checker approves; returns the executed approval. */
async function approve(approvalId: string) {
  const reply = await approver.post<{ status: string; result?: unknown }>(
    `/api/v1/approvals/${approvalId}/approve`,
    { comment: 'Checked' },
  );
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
  expect(reply.body.data.status).toBe('APPROVED');
  return reply.body.data;
}

const code = unique('P').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

/** What the product designer sends (a product read also carries figures and bookkeeping). */
const PRODUCT_FIELDS = [
  'providerId',
  'code',
  'name',
  'description',
  'minAmount',
  'maxAmount',
  'durationDays',
  'installmentCount',
  'serviceFeeType',
  'serviceFeeValue',
  'interestType',
  'interestValue',
  'interestBasis',
  'accrueInterestAfterMaturity',
  'penaltyRules',
  'allowConcurrentLoans',
  'requiresReview',
  'requiresScoring',
  'documentTypeIds',
  'eligibilityFilter',
  'eligibilityListId',
  'cycleConfig',
] as const;
const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]]));
let providerId = '';

describe('lending permissions', () => {
  it('refuses staff without lending rights', async () => {
    expect((await jdoe.get('/api/v1/lending/providers')).status).toBe(403);
    expect((await jdoe.get('/api/v1/lending/products')).status).toBe(403);
    expect((await jdoe.get('/api/v1/lending/taxes')).status).toBe(403);
  });
});

describe('a provider, under maker–checker', () => {
  let approvalId = '';

  it('validates the request now and keeps it out of the catalogue until approved', async () => {
    const invalid = await admin.post('/api/v1/lending/providers', { code: 'bad code', name: '' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error?.code).toBe('VALIDATION_FAILED');

    const reply = await admin.post<Ticket>('/api/v1/lending/providers', {
      code,
      name: `E2E Lender ${code}`,
      nplThresholdDays: 60,
      collectionAccountNo: '',
    });
    expect(reply.status).toBe(202);
    approvalId = reply.body.data.approvalId;

    const list = await admin.get<Array<{ code: string }>>('/api/v1/lending/providers');
    expect(list.body.data.some((p) => p.code === code)).toBe(false);
  });

  it('shows the checker a labelled view of the request', async () => {
    const detail = await approver.get<{
      presentation: { sentence: string; rows: Array<{ label: string }> } | null;
    }>(`/api/v1/approvals/${approvalId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.presentation?.sentence).toMatch(/create provider/);
    expect(detail.body.data.presentation?.rows.map((r) => r.label)).toContain('Collection account');
  });

  it('never lets the maker decide their own request', async () => {
    expect((await admin.post(`/api/v1/approvals/${approvalId}/approve`, {})).status).toBe(403);
  });

  it('creates the provider with its chart of accounts when approved', async () => {
    await approve(approvalId);
    const list = await admin.get<Array<{ id: string; code: string; nplThresholdDays: number }>>(
      '/api/v1/lending/providers',
    );
    const provider = list.body.data.find((p) => p.code === code);
    expect(provider?.nplThresholdDays).toBe(60);
    providerId = provider!.id;

    const accounts = await admin.get<Array<{ systemKey: string }>>(
      `/api/v1/lending/accounting/accounts?providerId=${providerId}`,
    );
    expect(accounts.body.data.map((a) => a.systemKey)).toEqual(
      expect.arrayContaining(['CASH', 'LOANS_RECEIVABLE', 'CAPITAL', 'TAX_PAYABLE']),
    );
  });

  it('refuses a second provider with the same code', async () => {
    const reply = await admin.post('/api/v1/lending/providers', { code, name: `Other ${code}` });
    expect(reply.status).toBe(409);
  });
});

describe('a provider created with its initial capital', () => {
  const fundedCode = unique('F').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  const reference = unique('INIT').replace(/[^\w.-]/g, '');

  it('asks for the bank reference with an initial capital', async () => {
    const reply = await admin.post('/api/v1/lending/providers', {
      code: fundedCode,
      name: `E2E Funded ${fundedCode}`,
      initialCapital: '120000.00',
    });
    expect(reply.status).toBe(400);
    expect(JSON.stringify(reply.body.error)).toContain('capitalReference');
  });

  it('shows the checker the capital, and posts it with the provider once approved', async () => {
    const reply = await admin.post<Ticket>('/api/v1/lending/providers', {
      code: fundedCode,
      name: `E2E Funded ${fundedCode}`,
      initialCapital: '120000.00',
      capitalReference: reference,
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(202);
    const detail = await approver.get<{
      presentation: { sentence: string; rows: Array<{ label: string }> } | null;
    }>(`/api/v1/approvals/${reply.body.data.approvalId}`);
    expect(detail.body.data.presentation?.sentence).toMatch(/initial capital/);
    expect(detail.body.data.presentation?.rows.map((r) => r.label)).toEqual(
      expect.arrayContaining(['Initial capital', 'Capital transfer reference']),
    );

    await approve(reply.body.data.approvalId);
    const list = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
    const funded = list.body.data.find((p) => p.code === fundedCode)!;
    const overview = await admin.get<{ funds: { cash: number; available: number } }>(
      `/api/v1/lending/accounting/overview?providerId=${funded.id}`,
    );
    expect(overview.body.data.funds).toMatchObject({ cash: 12_000_000, available: 12_000_000 });
    const journals = await admin.get<Array<{ type: string; total: number }>>(
      `/api/v1/lending/accounting/journals?providerId=${funded.id}`,
    );
    expect(journals.body.data).toEqual([expect.objectContaining({ type: 'CAPITAL', total: 12_000_000 })]);
  });
});

describe('capital and the books', () => {
  it('posts an approved capital injection and keeps the ledger balanced', async () => {
    const reference = unique('CAP').replace(/[^\w.-]/g, '');
    const reply = await admin.post<Ticket>('/api/v1/lending/accounting/capital', {
      providerId,
      direction: 'INJECT',
      amount: '250000.00',
      reference,
    });
    expect(reply.status).toBe(202);
    await approve(reply.body.data.approvalId);

    const overview = await admin.get<{ funds: { cash: number; available: number } }>(
      `/api/v1/lending/accounting/overview?providerId=${providerId}`,
    );
    expect(overview.body.data.funds.cash).toBe(25_000_000);
    expect(overview.body.data.funds.available).toBe(25_000_000);

    const checks = await admin.get<Array<{ ok: boolean; check: string }>>(
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);

    const journals = await admin.get<Array<{ type: string; total: number }>>(
      `/api/v1/lending/accounting/journals?providerId=${providerId}`,
    );
    expect(journals.body.data[0]).toMatchObject({ type: 'CAPITAL', total: 25_000_000 });
  });

  it('refuses a withdrawal larger than the fund before it reaches a checker', async () => {
    const reply = await admin.post('/api/v1/lending/accounting/capital', {
      providerId,
      direction: 'WITHDRAW',
      amount: '999999999.00',
      reference: unique('W').replace(/[^\w.-]/g, ''),
    });
    expect(reply.status).toBe(409);
  });

  it('exports the trial balance as a balanced CSV', async () => {
    const reply = await admin.get<{ filename: string; content: string }>(
      `/api/v1/lending/accounting/trial-balance/export?providerId=${providerId}`,
    );
    expect(reply.status).toBe(200);
    const csv = Buffer.from(reply.body.data.content, 'base64').toString('utf8');
    expect(csv).toContain('"Total","","250000.00","250000.00"');
  });
});

describe('products', () => {
  let productId = '';
  const productCode = unique('PR').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

  it('saves a new product as a draft at once, without a checker', async () => {
    const reply = await admin.post<string>('/api/v1/lending/products', {
      providerId,
      code: productCode,
      name: `Working capital ${productCode}`,
      description: 'Short-term working capital.',
      minAmount: '1000',
      maxAmount: '50000',
      durationDays: 30,
      installmentCount: 1,
      serviceFeeType: 'PERCENT',
      serviceFeeValue: '2',
      interestType: 'PERCENT_DAILY',
      interestValue: '0.1',
      interestBasis: 'SIMPLE',
      accrueInterestAfterMaturity: false,
      penaltyRules: [{ fromDay: 1, toDay: null, type: 'FIXED', value: '5', frequency: 'DAILY' }],
      requiresScoring: false,
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(201);

    const list = await admin.get<Array<{ id: string; code: string; status: string }>>(
      '/api/v1/lending/products',
    );
    const product = list.body.data.find((p) => p.code === productCode);
    expect(product?.status).toBe('DRAFT');
    expect(product?.id).toBe(reply.body.data);
    productId = product!.id;
  });

  it('changes a draft and its tiers at once', async () => {
    const current = await admin.get<Record<string, unknown>>(`/api/v1/lending/products/${productId}`);
    const reply = await admin.patch<string>(`/api/v1/lending/products/${productId}`, {
      ...pick(current.body.data, PRODUCT_FIELDS),
      description: 'Short-term working capital, revised.',
      version: current.body.data.version,
    });
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toBe(productId);
    const tiers = await admin.put<string>(`/api/v1/lending/products/${productId}/tiers`, {
      tiers: [{ minScore: 0, maxScore: 100, maxAmount: '50000' }],
    });
    expect(tiers.status, JSON.stringify(tiers.body.error)).toBe(200);
    const after = await admin.get<{ description: string; tiers: unknown[]; status: string }>(
      `/api/v1/lending/products/${productId}`,
    );
    expect(after.body.data).toMatchObject({ description: 'Short-term working capital, revised.', status: 'DRAFT' });
    expect(after.body.data.tiers).toHaveLength(1);
  });

  it('refuses, when asked, to activate a scored product without tiers: it would refuse every borrower', async () => {
    const current = await admin.get<Record<string, unknown>>(`/api/v1/lending/products/${productId}`);
    const scored = await admin.patch<string>(`/api/v1/lending/products/${productId}`, {
      ...pick(current.body.data, PRODUCT_FIELDS),
      requiresScoring: true,
      version: current.body.data.version,
    });
    expect(scored.status, JSON.stringify(scored.body.error)).toBe(200);
    expect((await admin.put(`/api/v1/lending/products/${productId}/tiers`, { tiers: [] })).status).toBe(200);

    const reply = await admin.post(`/api/v1/lending/products/${productId}/status`, { status: 'ACTIVE' });
    expect(reply.status).toBe(409);
    expect(reply.body.error?.message).toMatch(/scoring model|tiers/);
    // No request was left for a checker.
    const pending = await approver.get<Array<{ resourceId: string | null }>>('/api/v1/approvals?box=inbox&pageSize=100');
    expect(pending.body.data.some((a) => a.resourceId === productId)).toBe(false);

    // As it was, for the tests below.
    const again = await admin.get<Record<string, unknown>>(`/api/v1/lending/products/${productId}`);
    await admin.patch(`/api/v1/lending/products/${productId}`, {
      ...pick(again.body.data, PRODUCT_FIELDS),
      requiresScoring: false,
      version: again.body.data.version,
    });
    await admin.put(`/api/v1/lending/products/${productId}/tiers`, {
      tiers: [{ minScore: 0, maxScore: 100, maxAmount: '50000' }],
    });
  });

  it('refuses tiers above the product maximum when requested', async () => {
    const reply = await admin.put(`/api/v1/lending/products/${productId}/tiers`, {
      tiers: [{ minScore: 0, maxScore: 100, maxAmount: '90000' }],
    });
    expect(reply.status).toBe(400);
  });

  it('activates a draft only once a checker has reviewed the whole product, and quotes it', async () => {
    const reply = await admin.post<Ticket>(`/api/v1/lending/products/${productId}/status`, {
      status: 'ACTIVE',
    });
    expect(reply.status).toBe(202);
    const detail = await approver.get<{
      presentation: { impact: string[]; rows: Array<{ label: string }> } | null;
    }>(`/api/v1/approvals/${reply.body.data.approvalId}`);
    expect(detail.body.data.presentation?.rows.length).toBeGreaterThan(5);
    expect(detail.body.data.presentation?.impact.join(' ')).toMatch(/set up as a draft without a checker/);

    // What the checker sees is what goes live: the draft is frozen while it waits.
    const frozen = await admin.put(`/api/v1/lending/products/${productId}/tiers`, {
      tiers: [{ minScore: 0, maxScore: 100, maxAmount: '40000' }],
    });
    expect(frozen.status).toBe(409);

    await approve(reply.body.data.approvalId);
    const product = await admin.get<{ status: string; version: number }>(
      `/api/v1/lending/products/${productId}`,
    );
    expect(product.body.data.status).toBe('ACTIVE');

    const quote = await admin.post<{ principal: number; fee: number; interest: number }>(
      `/api/v1/lending/products/${productId}/quote`,
      { amount: '10000' },
    );
    expect(quote.status).toBe(200);
    // Money in minor units, like every other response: ETB 10,000 is 1,000,000.
    expect(quote.body.data).toMatchObject({ principal: 1_000_000, fee: 20_000, interest: 30_000 });
  });

  it('sends a change to a live product to a checker again', async () => {
    const reply = await admin.put<Ticket>(`/api/v1/lending/products/${productId}/tiers`, {
      tiers: [{ minScore: 0, maxScore: 100, maxAmount: '45000' }],
    });
    expect(reply.status).toBe(202);
    expect(reply.body.data.approvalId).toBeTruthy();
  });
});

describe('taxes, document types and customer lists', () => {
  it('creates an approved tax rule', async () => {
    const name = unique('VAT').slice(0, 40);
    const reply = await admin.post<Ticket>('/api/v1/lending/taxes', {
      name,
      ratePercent: '15',
      appliesToFee: true,
      appliesToInterest: false,
      appliesToPenalty: false,
      status: 'INACTIVE',
    });
    expect(reply.status).toBe(202);
    await approve(reply.body.data.approvalId);
    const taxes = await admin.get<Array<{ name: string }>>('/api/v1/lending/taxes');
    expect(taxes.body.data.some((t) => t.name === name)).toBe(true);
  });

  it('creates an approved provider document type', async () => {
    const name = unique('Licence').slice(0, 60);
    const reply = await admin.post<Ticket>('/api/v1/lending/document-types', {
      scope: 'PRODUCT',
      providerId,
      name,
      kind: 'PDF',
    });
    expect(reply.status).toBe(202);
    await approve(reply.body.data.approvalId);
    const types = await admin.get<Array<{ name: string; providerId: string }>>(
      '/api/v1/lending/document-types',
    );
    expect(types.body.data.find((t) => t.name === name)?.providerId).toBe(providerId);
  });

  it('uploads, exports and deletes a customer list', async () => {
    const csv = 'phone,name\r\n0911223344,Abebe Bekele\r\n0911223344,Duplicate\r\nnot-a-phone,X\r\n';
    const created = await admin.post<{
      list: { id: string; entryCount: number };
      summary: { total: number; inFile: number; duplicatesInFile: number; rejected: number };
    }>('/api/v1/lending/eligibility-lists', {
      providerId,
      name: unique('Payroll').slice(0, 60),
      file: { name: 'customers.csv', content: Buffer.from(csv).toString('base64') },
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    expect(created.body.data.summary).toMatchObject({ total: 1, inFile: 1, duplicatesInFile: 1, rejected: 1 });
    // The list as stored, its numbers counted (it read 0, saved before its numbers were).
    expect(created.body.data.list.entryCount).toBe(1);
    const id = created.body.data.list.id;

    const exported = await admin.get<{ content: string }>(`/api/v1/lending/eligibility-lists/${id}/export`);
    expect(Buffer.from(exported.body.data.content, 'base64').toString('utf8')).toContain('0911223344');

    expect((await admin.delete(`/api/v1/lending/eligibility-lists/${id}`)).status).toBe(200);
  });
});

describe('borrower data for scoring, its columns configured as in Gebeya', () => {
  const base64 = (text: string) => Buffer.from(text).toString('base64');
  const scoring = (path = '') => `/api/v1/lending/credit-scoring${path}`;
  let dataSetId = '';

  /** A scoring model request, approved by the checker. */
  async function model(parameters: unknown[]) {
    const requested = await admin.post<Ticket>(scoring(`/${providerId}/model`), { parameters });
    expect(requested.status, JSON.stringify(requested.body.error)).toBe(202);
    await approve(requested.body.data.approvalId);
  }

  it('reads the columns of a sample file, finding the phone column and the types', async () => {
    const sample = await admin.post<{
      columns: Array<{ name: string; type: string; isIdentifier: boolean; seen: string[] }>;
    }>(scoring(`/${providerId}/data-sets/sample`), {
      file: {
        name: 'sample.csv',
        content: base64('Mobile,Sector,Revenue\r\n0911223344,Retail,1200\r\n0911223355,Food,950\r\n'),
      },
    });
    expect(sample.status, JSON.stringify(sample.body.error)).toBe(200);
    expect(sample.body.data.columns).toEqual([
      { name: 'Mobile', type: 'string', isIdentifier: true, seen: [] },
      { name: 'Sector', type: 'string', isIdentifier: false, seen: ['Food', 'Retail'] },
      { name: 'Revenue', type: 'number', isIdentifier: false, seen: [] },
    ]);
  });

  it('checks an upload against the values a column lists, and lets rules pick only from them', async () => {
    const created = await admin.post<{ id: string }>(scoring(`/${providerId}/data-sets`), {
      name: unique('Business profile').slice(0, 60),
      columns: [
        { name: 'Mobile', type: 'string', isIdentifier: true },
        { name: 'Sector', type: 'string', isIdentifier: false, options: ['Retail', 'Food'] },
        { name: 'Revenue', type: 'number', isIdentifier: false },
      ],
    });
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    dataSetId = created.body.data.id;

    const upload = await admin.post<{ accepted: number; rejections: Array<{ reason: string }> }>(
      scoring(`/data-sets/${dataSetId}/uploads`),
      {
        file: {
          name: 'data.csv',
          content: base64('mobile,sector,revenue\r\n0911223344,retail,1200\r\n0911223355,Mining,950\r\n'),
        },
      },
    );
    expect(upload.body.data.accepted).toBe(1);
    expect(upload.body.data.rejections[0]?.reason).toMatch(/Sector must be one of Retail, Food/);

    const view = await admin.get<{ catalogue: Array<{ key: string; options?: string[]; strict?: boolean }> }>(
      scoring(`/${providerId}`),
    );
    expect(view.body.data.catalogue.find((f) => f.key === 'Sector')).toMatchObject({
      options: ['Retail', 'Food'],
      strict: true,
    });

    const offList = await admin.post(scoring(`/${providerId}/model`), {
      parameters: [{ field: 'Sector', weight: 10, rules: [{ operator: '==', value: 'Mining', score: 10 }] }],
    });
    expect(offList.status).toBe(400);
    await model([{ field: 'Sector', weight: 10, rules: [{ operator: 'in', value: 'Retail,Food', score: 10 }] }]);
  });

  it('changes the columns, but not what the approved model reads', async () => {
    const current = async () =>
      (await admin.get<{ dataSets: Array<{ id: string; version: number; name: string }> }>(scoring(`/${providerId}`))).body.data.dataSets.find(
        (d) => d.id === dataSetId,
      )!;
    const set = await current();
    const columns = (sector: Record<string, unknown>) => [
      { name: 'Mobile', type: 'string', isIdentifier: true },
      sector,
      { name: 'Revenue', type: 'number', isIdentifier: false },
    ];
    const edit = (body: Record<string, unknown>) =>
      admin.patch<{ version: number; columns: Array<{ name: string }> }>(scoring(`/data-sets/${dataSetId}`), {
        name: set.name,
        version: set.version,
        ...body,
      });

    const dropsFood = await edit({ columns: columns({ name: 'Sector', type: 'string', isIdentifier: false, options: ['Retail'] }) });
    expect(dropsFood.status).toBe(409);
    expect(dropsFood.body.error?.message).toMatch(/scored by the model with Food/);
    const renamed = await edit({ columns: columns({ name: 'Industry', type: 'string', isIdentifier: false }) });
    expect(renamed.status).toBe(409);

    const added = await edit({
      columns: [
        ...columns({ name: 'Sector', type: 'string', isIdentifier: false, options: ['Retail', 'Food', 'Services'] }),
        { name: 'Notes', type: 'string', isIdentifier: false },
      ],
    });
    expect(added.status, JSON.stringify(added.body.error)).toBe(200);
    expect(added.body.data.columns.map((c) => c.name)).toEqual(['Mobile', 'Sector', 'Revenue', 'Notes']);
    // The version read before the change is now stale.
    expect((await edit({ columns: columns({ name: 'Sector', type: 'string', isIdentifier: false }) })).status).toBe(409);
  });

  it('deletes a data set with its rows once the model no longer reads it', async () => {
    expect((await admin.delete(scoring(`/data-sets/${dataSetId}`))).status).toBe(409);
    await model([]);
    expect((await admin.delete(scoring(`/data-sets/${dataSetId}`))).status).toBe(200);
    const view = await admin.get<{ dataSets: Array<{ id: string }> }>(scoring(`/${providerId}`));
    expect(view.body.data.dataSets.some((d) => d.id === dataSetId)).toBe(false);
  });
});
