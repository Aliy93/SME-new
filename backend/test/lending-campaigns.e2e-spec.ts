import { createServer, type Server } from 'node:http';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dayFromInstant, dayStart, dayToIso } from '#modules/lending/domain/business-date.js';
import { SmsCampaignSender } from '#modules/lending/campaigns/application/sms-campaign-sender.service.js';
import { freshIp, unique, useApi, type ApiClient, type ApiReply } from './support/api.js';
import { satisfyBankDocuments } from './support/lending.js';

// SMS campaigns against a stand-in for the SMS provider: nothing goes out
// before a second person approves, the group is fixed at that moment, each
// person gets the message once, within the daily limit and the sending hours,
// and nobody who asked for no offers gets one.

const gateway = vi.hoisted(() => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  process.env.SMS_API_URL = `http://127.0.0.1:${port}/send`;
  return { port, received: [] as Array<{ to: string; text: string }>, down: false };
});

const api = useApi();
const SESSION = 'x-lending-borrower-session';
const TODAY = dayFromInstant(new Date());
const today = dayToIso(TODAY);
/** An hour of the business day, as the sender's clock. */
const at = (hour: number) => new Date(dayStart(TODAY).getTime() + hour * 3_600_000);
const ref = (prefix: string) => unique(prefix).replace(/[^\w.-]/g, '');

let server: Server;
let admin: ApiClient;
let approver: ApiClient;
let prisma: PrismaService;
let providerId = '';
let productId = '';
const people: Array<{ phone: string; id: string; session: string }> = [];

interface Campaign {
  id: string;
  status: string;
  version: number;
  pendingApprovalId: string | null;
  approvedBy: string | null;
  counts: Record<string, number>;
}

async function approve(approvalId: string, by = approver) {
  const reply = await by.post<{ status: string }>(`/api/v1/approvals/${approvalId}/approve`, { comment: 'Checked' });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body.data;
}
async function makeAndCheck(path: string, body: unknown) {
  const reply = await admin.post<{ approvalId: string }>(path, body);
  // A product is saved as a draft at once; its activation is what a checker approves.
  if (path === '/api/v1/lending/products') {
    expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(201);
    return;
  }
  expect(reply.status, `${path}: ${JSON.stringify(reply.body.error)}`).toBe(202);
  expect((await approve(reply.body.data.approvalId)).status).toBe('APPROVED');
}

/** A borrower with an open loan from the provider. */
async function newBorrower(withLoan: boolean) {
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
  await call('POST', '/auth/test-login', { phone });
  if (withLoan) {
    let accounts = await call<Array<{ accountNumber: string }>>('GET', '/accounts');
    if (accounts.body.data.length === 0) {
      await call('POST', '/accounts/refresh');
      accounts = await call('GET', '/accounts');
    }
    await satisfyBankDocuments((method, path, body) => call(method, path.replace('/api/v1/lending/app', ''), body), admin);
    const application = await call<{ loanId: string | null }>('POST', '/applications', {
      productId,
      amount: '1000',
      accountNumber: accounts.body.data[0]!.accountNumber,
    });
    expect(application.status, JSON.stringify(application.body.error)).toBe(200);
  }
  const row = await prisma.client.borrower.findUniqueOrThrow({ where: { phoneNumber: `251${phone.slice(1)}` } });
  people.push({ phone: row.phoneNumber, id: row.id, session });
  return people.at(-1)!;
}

const draft = (over: Record<string, unknown> = {}) => ({
  name: unique('Campaign').slice(0, 60),
  purpose: 'NOTICE',
  providerId,
  audience: { group: 'OPEN_LOAN' },
  bodyEn: 'Dear {name}, {lender} is closed on Monday.',
  bodyAm: 'ውድ {name}፣ {lender} ሰኞ ዝግ ነው።',
  startOn: today,
  ...over,
});
const create = async (over: Record<string, unknown> = {}) => {
  const reply = await admin.post<{ id: string }>('/api/v1/lending/campaigns', draft(over));
  expect(reply.status, JSON.stringify(reply.body.error)).toBe(201);
  return reply.body.data.id;
};
const get = async (id: string) => (await admin.get<Campaign>(`/api/v1/lending/campaigns/${id}`)).body.data;
const submit = (id: string) => admin.post<{ approvalId: string }>(`/api/v1/lending/campaigns/${id}/submit`, {});
const started = async (over: Record<string, unknown> = {}) => {
  const id = await create(over);
  const request = await submit(id);
  expect(request.status, JSON.stringify(request.body.error)).toBe(202);
  expect((await approve(request.body.data.approvalId)).status).toBe('APPROVED');
  return id;
};
const send = (now = at(10)) => api.app.get(SmsCampaignSender).run(now);
const settings = (values: Record<string, unknown>) => admin.patch('/api/v1/settings', { values });
const saveSetting = async (key: string, value: unknown) => {
  const reply = await settings({ [key]: value });
  expect(reply.status, JSON.stringify(reply.body.error)).toBeLessThan(300);
  const pending = (reply.body.meta as { approval?: { id: string } } | undefined)?.approval?.id;
  // Settings are decided by an administrator, not by the lending approver.
  if (pending) expect((await approve(pending, await api.as('useradmin'))).status).toBe('APPROVED');
};

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += String(c)));
    req.on('end', () => {
      if (gateway.down) {
        res.statusCode = 500;
        res.end('down');
        return;
      }
      const form = new URLSearchParams(body);
      gateway.received.push({ to: form.get('to') ?? '', text: form.get('text') ?? '' });
      res.end('OK');
    });
  });
  await new Promise<void>((resolve) => server.listen(gateway.port, '127.0.0.1', resolve));
  prisma = api.app.get(PrismaService);
  admin = await api.as('admin');
  approver = await api.as('approver');
  const code = unique('CMP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
  await makeAndCheck('/api/v1/lending/providers', { code, name: `Campaign Lender ${code}` });
  const providers = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/providers');
  providerId = providers.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck('/api/v1/lending/accounting/capital', { providerId, direction: 'INJECT', amount: '50000.00', reference: ref('CAP') });
  await makeAndCheck('/api/v1/lending/products', {
    providerId,
    code,
    name: `Campaign loan ${code}`,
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
  const products = await admin.get<Array<{ id: string; code: string }>>('/api/v1/lending/products');
  productId = products.body.data.find((p) => p.code === code)!.id;
  await makeAndCheck(`/api/v1/lending/products/${productId}/status`, { status: 'ACTIVE' });
  for (let i = 0; i < 3; i += 1) await newBorrower(true);
  // Never borrowed from this lender.
  await newBorrower(false);
  // Messages about the new loans are not what is tested here.
  gateway.received.length = 0;
});

afterAll(async () => {
  // Anything this file left running must not send during another.
  await prisma.client.smsCampaign.updateMany({
    where: { providerId, status: { in: ['SENDING', 'PAUSED'] } },
    data: { status: 'CANCELLED' },
  });
  await new Promise((resolve) => server?.close(resolve));
});

describe('a draft', () => {
  it('is previewed before anything is saved: who, how many, what it says', async () => {
    const reply = await admin.post<{
      recipients: number;
      optedOut: number;
      days: number;
      sample: Array<{ phone: string; message: string }>;
      amharic: { unicode: boolean };
    }>('/api/v1/lending/campaigns/preview', draft());
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data).toMatchObject({ recipients: 3, optedOut: 0, days: 1 });
    expect(reply.body.data.amharic.unicode).toBe(true);
    expect(reply.body.data.sample).toHaveLength(3);
    expect(reply.body.data.sample[0]!.message).not.toContain('{');
    expect(reply.body.data.sample[0]!.phone).toContain('*');
  });

  it.each([
    ['an unknown placeholder', { bodyEn: 'Dear {nmae}, hello there' }],
    ['no Amharic', { bodyAm: '' }],
    ['a start in the past', { startOn: '2020-01-01' }],
    ['HTML', { bodyEn: 'Hello <b>you</b> there' }],
    ['days that mean nothing', { audience: { group: 'ALL', days: 3 } }],
    ['another field', { approved: true }],
  ])('with %s is refused', async (_name, over) => {
    expect((await admin.post('/api/v1/lending/campaigns', draft(over))).status).toBe(400);
  });

  it('sends nothing, and an empty group cannot be submitted', async () => {
    await create();
    expect((await send()).sent).toBe(0);
    expect(gateway.received).toEqual([]);
    const nobody = await create({ audience: { group: 'OVERDUE', days: 300 } });
    expect((await submit(nobody)).status).toBe(409);
  });
});

describe('starting', () => {
  it('needs a second person, and what was approved is what is sent', async () => {
    const id = await create();
    const request = await submit(id);
    expect(request.status).toBe(202);
    expect((await get(id)).pendingApprovalId).toBe(request.body.data.approvalId);
    // Waiting: it cannot be changed, submitted again, or approved by its maker.
    const current = await get(id);
    expect((await admin.put(`/api/v1/lending/campaigns/${id}`, { ...draft(), version: current.version })).status).toBe(409);
    expect((await submit(id)).status).toBe(409);
    expect((await admin.post(`/api/v1/approvals/${request.body.data.approvalId}/approve`, {})).status).toBe(403);
    expect((await send()).sent).toBe(0);
    expect((await approve(request.body.data.approvalId)).status).toBe('APPROVED');
    expect(await get(id)).toMatchObject({ status: 'SENDING', counts: { QUEUED: 3 } });

    expect(await send()).toMatchObject({ sent: 3, failed: 0 });
    expect(new Set(gateway.received.map((m) => m.to))).toEqual(
      new Set(people.slice(0, 3).map((p) => `0${p.phone.slice(3)}`)),
    );
    expect(await get(id)).toMatchObject({ status: 'COMPLETED', counts: { SENT: 3, QUEUED: 0 } });
  });

  it('a changed campaign needs a new request', async () => {
    const id = await create();
    const request = await submit(id);
    await prisma.client.smsCampaign.update({ where: { id }, data: { version: { increment: 1 }, bodyEn: 'Something else entirely' } });
    const decided = await approver.post<{ status: string }>(`/api/v1/approvals/${request.body.data.approvalId}/approve`, {});
    expect(decided.body.data?.status ?? 'REFUSED').not.toBe('APPROVED');
    expect(await get(id)).toMatchObject({ status: 'DRAFT', counts: { QUEUED: 0 } });
  });
});

describe('each person', () => {
  it('gets a message once, whatever runs twice', async () => {
    gateway.received.length = 0;
    const id = await started();
    await Promise.all([send(), send(), send()]);
    await send();
    const counts = new Map<string, number>();
    for (const m of gateway.received) counts.set(m.to, (counts.get(m.to) ?? 0) + 1);
    expect([...counts.values()]).toEqual([1, 1, 1]);
    expect((await get(id)).counts).toMatchObject({ SENT: 3, QUEUED: 0, SENDING: 0 });
  });

  it('is not written to again after a sender stopped half-way', async () => {
    const id = await started();
    const [first] = await prisma.client.smsCampaignRecipient.findMany({ where: { campaignId: id }, take: 1 });
    await prisma.client.smsCampaignRecipient.update({
      where: { id: first!.id },
      data: { status: 'SENDING', claimedAt: new Date(Date.now() - 11 * 60_000) },
    });
    gateway.received.length = 0;
    await api.app.get(SmsCampaignSender).run(new Date(Math.max(Date.now(), at(10).getTime())));
    await send();
    expect(gateway.received.map((m) => m.to)).not.toContain(`0${first!.phoneNumber.slice(3)}`);
    expect(await get(id)).toMatchObject({ status: 'COMPLETED', counts: { SENT: 2, UNKNOWN: 1 } });
  });

  it('who joins the group later does not get it', async () => {
    const id = await started();
    await newBorrower(true);
    gateway.received.length = 0;
    await send();
    expect((await get(id)).counts.SENT).toBe(3);
    // and the next campaign counts four
    const preview = await admin.post<{ recipients: number }>('/api/v1/lending/campaigns/preview', draft());
    expect(preview.body.data.recipients).toBe(4);
  });
});

describe('offers', () => {
  it('leave out whoever asked for none, up to the last moment', async () => {
    const [app, branch] = people;
    const choice = await api.call('POST', '/api/v1/lending/app/offers', {
      clientIp: freshIp(),
      headers: { [SESSION]: app!.session },
      body: { accepts: false },
    });
    expect(choice.status, JSON.stringify(choice.body.error)).toBe(200);
    const offer = draft({ purpose: 'OFFER' });
    const preview = await admin.post<{ recipients: number; optedOut: number }>('/api/v1/lending/campaigns/preview', offer);
    expect(preview.body.data).toMatchObject({ recipients: 3, optedOut: 1 });

    const id = await started({ purpose: 'OFFER' });
    // After approval, before sending, another one asks their branch.
    expect((await admin.put(`/api/v1/lending/borrowers/${branch!.id}/offers`, { accepts: false })).status).toBe(200);
    gateway.received.length = 0;
    expect(await send()).toMatchObject({ sent: 2, skipped: 1 });
    const reached = gateway.received.map((m) => m.to);
    for (const p of [app!, branch!]) expect(reached).not.toContain(`0${p.phone.slice(3)}`);
    expect((await get(id)).counts).toMatchObject({ SENT: 2, SKIPPED: 1 });

    // Service information still reaches them.
    gateway.received.length = 0;
    await started();
    expect((await send()).sent).toBe(4);
    for (const p of [app!, branch!]) {
      expect((await admin.put(`/api/v1/lending/borrowers/${p.id}/offers`, { accepts: true })).status).toBe(200);
    }
  });

  it('leave out whoever defaulted: the NPL flag clears with the write-off, the default stays', async () => {
    const everybody = { audience: { group: 'ALL' } };
    const count = async (purpose: string) =>
      (await admin.post<{ recipients: number }>('/api/v1/lending/campaigns/preview', draft({ ...everybody, purpose })))
        .body.data.recipients;
    const before = { offer: await count('OFFER'), notice: await count('NOTICE') };
    const third = people[2]!;
    const loan = await prisma.client.loan.findFirstOrThrow({ where: { borrowerId: third.id, providerId } });
    await prisma.client.loan.update({ where: { id: loan.id }, data: { status: 'WRITTEN_OFF' } });
    try {
      expect(await count('OFFER')).toBe(before.offer - 1);
      // Service information still reaches them.
      expect(await count('NOTICE')).toBe(before.notice);
    } finally {
      await prisma.client.loan.update({ where: { id: loan.id }, data: { status: loan.status } });
    }
  });
});

describe('limits', () => {
  it('nothing goes out outside the sending hours', async () => {
    const id = await started();
    gateway.received.length = 0;
    for (const hour of [0, 5, 7.9, 19, 23]) expect((await send(at(hour))).waiting).toMatch(/hours/);
    expect(gateway.received).toEqual([]);
    expect((await send(at(8))).sent).toBe(4);
    expect((await get(id)).status).toBe('COMPLETED');
  });

  it('the daily limit holds over all campaigns, and the rest wait', async () => {
    const sentToday = await prisma.client.smsCampaignRecipient.count({
      where: { claimedAt: { gte: dayStart(TODAY) }, status: { in: ['SENT', 'FAILED', 'UNKNOWN', 'SENDING'] } },
    });
    await saveSetting('notifications.campaignDailyLimit', sentToday + 3);
    try {
      const [first, second] = [await started(), await started()];
      gateway.received.length = 0;
      expect(await send()).toMatchObject({ sent: 3, waiting: 'The daily limit is reached.' });
      expect((await send()).sent).toBe(0);
      expect((await get(first)).counts).toMatchObject({ SENT: 3, QUEUED: 1 });
      expect((await get(second)).counts).toMatchObject({ QUEUED: 4 });
    } finally {
      await saveSetting('notifications.campaignDailyLimit', 1000);
    }
    expect((await send()).sent).toBe(5);
  });

  it('a campaign starts on its day', async () => {
    const id = await started({ startOn: dayToIso(TODAY + 2) });
    expect((await send()).sent).toBe(0);
    expect((await get(id)).counts.QUEUED).toBe(4);
    expect((await admin.post(`/api/v1/lending/campaigns/${id}/cancel`, {})).status).toBe(200);
  });

  it('it can be paused, resumed and cancelled at once', async () => {
    const id = await started();
    expect((await admin.post(`/api/v1/lending/campaigns/${id}/pause`, {})).status).toBe(200);
    expect((await send()).sent).toBe(0);
    expect((await admin.post(`/api/v1/lending/campaigns/${id}/resume`, {})).status).toBe(200);
    expect((await admin.post(`/api/v1/lending/campaigns/${id}/cancel`, {})).status).toBe(200);
    expect((await send()).sent).toBe(0);
    expect((await admin.post(`/api/v1/lending/campaigns/${id}/resume`, {})).status).toBe(409);
    expect((await get(id)).status).toBe('CANCELLED');
  });

  it('a provider that keeps refusing pauses the campaign instead of losing everybody', async () => {
    await newBorrower(true);
    await newBorrower(true);
    const id = await started();
    gateway.down = true;
    await send();
    gateway.down = false;
    const campaign = await get(id);
    expect(campaign.status).toBe('PAUSED');
    expect(campaign.counts.FAILED).toBeGreaterThanOrEqual(5);
  });
});

describe('who may', () => {
  it('only staff with the right, and provider staff only for their own', async () => {
    const jdoe = await api.as('jdoe');
    expect((await jdoe.get('/api/v1/lending/campaigns')).status).toBe(403);
    expect((await jdoe.post('/api/v1/lending/campaigns', draft())).status).toBe(403);
    const log = await admin.get<Array<{ template: string; entity: string | null }>>(
      '/api/v1/lending/notifications/logs?pageSize=50',
    );
    expect(log.body.data.some((l) => l.template === 'CAMPAIGN' && l.entity === 'SmsCampaign')).toBe(true);
  });
});
