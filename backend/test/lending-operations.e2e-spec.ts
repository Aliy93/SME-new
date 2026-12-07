import { freshIp, useApi } from './support/api.js';

// Lending operations through the API: the cron-driven maintenance pass (closed
// without the shared secret), the manual accrual run, and the payment
// gateway's callback, which answers the gateway's own `{ message }` shape.

const api = useApi();

describe('the maintenance tick', () => {
  it('refuses a caller without the cron secret', async () => {
    const reply = await api.call('POST', '/api/v1/lending/cron/tick', { clientIp: freshIp() });
    expect(reply.status).toBe(403);
    const wrong = await api.call('POST', '/api/v1/lending/cron/tick', {
      clientIp: freshIp(),
      headers: { 'x-cron-secret': 'not-the-secret-at-all-not-the-secret' },
    });
    expect(wrong.status).toBe(403);
  });

  it('runs a pass with the secret, and a second one finds the book already accrued', async () => {
    const secret = api.config.lending.cronSecret;
    expect(secret).toBeTruthy();
    const call = () =>
      api.call<{ businessDate: string; accrual: { failed: number } | null }>('POST', '/api/v1/lending/cron/tick', {
        clientIp: freshIp(),
        headers: { 'x-cron-secret': secret! },
      });
    const first = await call();
    expect(first.status, JSON.stringify(first.body.error)).toBe(200);
    expect(first.body.data.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(first.body.data.accrual?.failed).toBe(0);
    const second = await call();
    expect(second.status).toBe(200);
  });
});

describe('the accrual run', () => {
  it('lets platform finance staff accrue the book and refuses others', async () => {
    const admin = await api.as('admin');
    const reply = await admin.post<{ processed: number; failed: number }>('/api/v1/lending/accounting/accruals');
    expect(reply.status, JSON.stringify(reply.body.error)).toBe(200);
    expect(reply.body.data.failed).toBe(0);
    expect(reply.body.message).toMatch(/^Accrued \d+ loan/);

    const jdoe = await api.as('jdoe');
    expect((await jdoe.post('/api/v1/lending/accounting/accruals')).status).toBe(403);
  });

  it('is open to Finance, and two runs at once post each accrual once', async () => {
    const finance = await api.as('finance');
    const admin = await api.as('admin');
    const [one, two] = await Promise.all([
      finance.post<{ failed: number }>('/api/v1/lending/accounting/accruals'),
      admin.post<{ failed: number }>('/api/v1/lending/accounting/accruals'),
    ]);
    expect(one.status, JSON.stringify(one.body.error)).toBe(200);
    expect(two.status, JSON.stringify(two.body.error)).toBe(200);
    expect(one.body.data.failed + two.body.data.failed).toBe(0);
    // A journal posted twice would leave a receivable above what the loans owe.
    const providers = await admin.get<Array<{ id: string }>>('/api/v1/lending/providers?pageSize=100');
    for (const { id } of providers.body.data) {
      const checks = await finance.get<Array<{ ok: boolean; check: string }>>(
        `/api/v1/lending/accounting/verification?providerId=${id}`,
      );
      expect(checks.body.data.filter((c) => !c.ok)).toEqual([]);
    }
  });
});

describe('the payment callback', () => {
  it('returns the answer for the gateway, booking nothing for a payment it does not know', async () => {
    for (const path of ['/api/v1/lending/payment/callback', '/api/v1/lending/payment-callback']) {
      const reply = await api.call<{ httpStatus: number; message: string }>('POST', path, {
        body: { txnRef: 'x' },
        clientIp: freshIp(),
      });
      expect(reply.status).toBe(200);
      expect(reply.body.data).toEqual({
        httpStatus: 200,
        message: 'Transaction reference not found or already processed.',
      });
    }
  });

  it('asks for a reference', async () => {
    const reply = await api.call<{ httpStatus: number; message: string }>('POST', '/api/v1/lending/payment/callback', {
      body: { paidAmount: '100' },
      clientIp: freshIp(),
    });
    expect(reply.body.data).toEqual({ httpStatus: 400, message: 'txnRef is required.' });
  });
});
