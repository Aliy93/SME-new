import { randomUUID } from 'node:crypto';
import { UNPREFIXED_ROUTES } from '#bootstrap/setup-app.js';
import { collectRoutes, type RouteInfo } from '../src/cli/support/routes.js';
import { SYSTEM_ROLES } from '#modules/authorization/domain/permission-catalogue.js';
import { DEMO_PHONES } from '../prisma/demo-accounts.js';
import { freshIp, unique, useApi, type ApiClient } from './support/api.js';

/*
 * The security regression pack (docs/security/security-regression.md): one
 * block per finding of the sister project's assessment, named after it, plus
 * the cases of the UAT security sheet that a machine can check. It runs with
 * the other API tests; `npm run test:security` runs it alone. The browser side
 * (CSRF, headers, cookies) is frontend/src/security-regression.spec.ts.
 */

const api = useApi();
let admin: ApiClient;
let jdoe: ApiClient;
let routes: RouteInfo[];

/** No test waits for the limiter: every probe comes from its own address. */
const probe = (r: RouteInfo, options: { token?: string; headers?: Record<string, string> } = {}) =>
  api.call('GET' === r.method ? 'GET' : r.method, r.path.replace(/:\w+/g, randomUUID()), {
    clientIp: freshIp(),
    body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {},
    ...options,
  });

const named = (r: RouteInfo) => `${r.method} ${r.path}`;

/** Runs the probes a few at a time and returns the endpoints that answered differently. */
async function answeringOtherThan(
  expected: number,
  list: RouteInfo[],
  send: (r: RouteInfo) => Promise<{ status: number }>,
): Promise<string[]> {
  const wrong: string[] = [];
  const queue = [...list];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const { status } = await send(r);
        if (status !== expected) wrong.push(`${named(r)} → ${status}`);
      }
    }),
  );
  return wrong;
}

const base64 = (text: string) => Buffer.from(text).toString('base64');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');

beforeAll(async () => {
  admin = await api.as('admin');
  jdoe = await api.as('jdoe');
  routes = collectRoutes(api.app, { apiPrefix: 'api', defaultVersion: '1', unprefixed: UNPREFIXED_ROUTES });
});

describe('CWE-285 improper authorisation', () => {
  it('no staff endpoint answers without a sign-in', async () => {
    const staff = routes.filter((r) => r.access.kind !== 'public');
    expect(staff.length).toBeGreaterThan(150);
    expect(await answeringOtherThan(401, staff, (r) => probe(r))).toEqual([]);
  });

  it('no endpoint answers staff whose role does not grant it', async () => {
    const granted = SYSTEM_ROLES['USER']!.permissions;
    const has = (p: string) => granted.some((g) => g === p || g.startsWith(`${p}:`));
    const closed = routes.filter(
      (r) =>
        r.access.kind === 'restricted' &&
        !(r.access.all.length ? r.access.all.every(has) : r.access.any.some(has)),
    );
    expect(closed.length).toBeGreaterThan(130);
    expect(await answeringOtherThan(403, closed, (r) => probe(r, { token: jdoe.token }))).toEqual([]);
  });

  it('every endpoint declares who may call it', () => {
    expect(routes.filter((r) => r.access.kind === 'denied').map(named)).toEqual([]);
  });

  it('an administrator cannot change, reset or delete a Super Admin', async () => {
    const useradmin = await api.as('useradmin');
    const found = await admin.get<Array<{ id: string; username: string; version: number }>>(
      `/api/v1/users?search=${DEMO_PHONES.admin}&pageSize=50`,
    );
    const target = found.body.data.find((u) => u.username === DEMO_PHONES.admin)!;
    const update = await useradmin.patch(`/api/v1/users/${target.id}`, {
      version: target.version,
      fullName: 'Taken Over',
    });
    expect(update.status).toBe(403);
    const reset = await useradmin.post(`/api/v1/users/${target.id}/reset-password`, {
      newPassword: 'Taken-Over-2026!x',
    });
    expect(reset.status).toBe(403);
    expect((await useradmin.delete(`/api/v1/users/${target.id}`)).status).toBe(403);
  });

  it('a maker never decides their own request', async () => {
    const request = await admin.post<{ approvalId: string }>('/api/v1/lending/taxes', {
      name: unique('Own').slice(0, 40),
      ratePercent: '1',
      appliesToFee: true,
      appliesToInterest: false,
      appliesToPenalty: false,
      status: 'INACTIVE',
    });
    expect(request.status, JSON.stringify(request.body.error)).toBe(202);
    const own = await admin.post(`/api/v1/approvals/${request.body.data.approvalId}/approve`, { comment: 'mine' });
    expect(own.status).toBe(403);
    expect((await admin.post(`/api/v1/approvals/${request.body.data.approvalId}/cancel`, {})).status).toBeLessThan(300);
  });
});

describe('SE-002 each kind of session reaches only its own area', () => {
  const SESSION = 'x-lending-borrower-session';
  let borrower: string;

  beforeAll(async () => {
    const reply = await api.call('POST', '/api/v1/lending/app/auth/test-login', {
      clientIp: freshIp(),
      body: { phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` },
    });
    borrower = reply.body.meta!.borrowerSession!.token;
  });

  it('a borrower session opens no staff endpoint', async () => {
    const staff = routes.filter((r) => r.access.kind !== 'public' && r.method === 'GET');
    const wrong = await answeringOtherThan(401, staff, (r) => probe(r, { headers: { [SESSION]: borrower } }));
    expect(wrong).toEqual([]);
    expect(
      (await api.call('GET', '/api/v1/users/me', { clientIp: freshIp(), token: borrower })).status,
    ).toBe(401);
  });

  it('a staff session opens no borrower endpoint', async () => {
    for (const path of ['me', 'loans', 'accounts', 'products']) {
      const reply = await jdoe.get(`/api/v1/lending/app/${path}`);
      expect(reply.status, path).toBe(401);
    }
    const asBorrower = await api.call('GET', '/api/v1/lending/app/me', {
      clientIp: freshIp(),
      headers: { [SESSION]: admin.token },
    });
    expect(asBorrower.status).toBe(401);
  });
});

describe('VA-001 values outside their range', () => {
  const tax = (ratePercent: string) => ({
    name: unique('Rate').slice(0, 40),
    ratePercent,
    appliesToFee: true,
    appliesToInterest: false,
    appliesToPenalty: false,
    status: 'INACTIVE',
  });

  it.each(['-1', '-0.01', '100.01', '1000', '1e3', 'NaN', 'Infinity', '15%', '', ' '])(
    'a tax rate of "%s" is refused',
    async (rate) => {
      const reply = await admin.post('/api/v1/lending/taxes', tax(rate));
      expect(reply.status).toBe(400);
    },
  );

  it.each(['-1', '0', '1e6', '10.001', 'NaN', '99999999999999999999'])(
    'an amount of "%s" is refused wherever money is entered',
    async (amount) => {
      const providers = await admin.get<Array<{ id: string }>>('/api/v1/lending/providers');
      const providerId = providers.body.data[0]?.id ?? randomUUID();
      const reply = await admin.post('/api/v1/lending/accounting/capital', {
        providerId,
        direction: 'INJECT',
        amount,
        reference: unique('R').replace(/[^\w.-]/g, ''),
      });
      expect(reply.status).toBeGreaterThanOrEqual(400);
      expect(reply.status).toBeLessThan(500);
    },
  );

  it('unknown fields are refused, not ignored', async () => {
    const reply = await admin.post('/api/v1/lending/taxes', { ...tax('1'), approvedBy: 'me' });
    expect(reply.status).toBe(400);
  });
});

describe('VA-003 uploads', () => {
  const provider = (icon: string) => ({
    code: unique('UP').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
    name: 'Upload probe',
    icon,
  });

  it.each([
    ['HTML named PNG', `data:image/png;base64,${base64('<html><script>alert(1)</script></html>')}`],
    ['a JPEG label on a PNG', `data:image/jpeg;base64,${PNG}`],
    ['a script type', `data:text/html;base64,${base64('<b>x</b>')}`],
    ['an SVG with a script', `data:image/svg+xml;base64,${base64('<svg><script>alert(1)</script></svg>')}`],
    ['an SVG with an event handler', `data:image/svg+xml;base64,${base64('<svg onload="alert(1)"/>')}`],
    ['an SVG that loads from elsewhere', `data:image/svg+xml;base64,${base64('<svg><image href="https://evil.example/x"/></svg>')}`],
    ['a link instead of a file', 'https://evil.example/logo.png'],
    ['loose base64', 'data:image/png;base64,iVBO Rw0K'],
  ])('a provider icon that is %s is refused', async (_name, icon) => {
    expect((await admin.post('/api/v1/lending/providers', provider(icon))).status).toBe(400);
  });

  it.each(['platform.logo', 'company.logo'])('a disguised %s is refused', async (key) => {
    const reply = await admin.patch('/api/v1/settings', {
      values: { [key]: `data:image/png;base64,${base64('<html></html>')}` },
    });
    expect(reply.status).toBe(400);
  });

  it.each(['customers.php.csv', 'customers.csv.exe', 'page.html', '../../customers.jsp.csv'])(
    'a customer list named %s is refused',
    async (name) => {
      const providers = await admin.get<Array<{ id: string }>>('/api/v1/lending/providers');
      const reply = await admin.post('/api/v1/lending/eligibility-lists', {
        providerId: providers.body.data[0]?.id ?? randomUUID(),
        name: unique('List').slice(0, 60),
        file: { name, content: base64('phone\r\n0911223344\r\n') },
      });
      expect(reply.status).toBe(400);
    },
  );
});

describe('HTML in fields', () => {
  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '</div>', '<!-- x -->'])(
    '%s is refused in any field of any request',
    async (markup) => {
      const reply = await admin.post('/api/v1/lending/providers', {
        code: unique('MK').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20),
        name: `Lender ${markup}`,
      });
      expect(reply.status).toBe(400);
      expect(JSON.stringify(reply.body)).toContain('name');
      const me = await admin.get<{ version: number }>('/api/v1/users/me');
      const profile = await admin.patch('/api/v1/users/me', { version: me.body.data.version, fullName: markup });
      expect(profile.status).toBe(400);
    },
  );
});

describe('SE-005 errors leak nothing', () => {
  const LEAKS = /node_modules|\bat [\w.]+ \(|prisma|sqlserver|stack|\.ts:\d+|SELECT |dbo\./i;

  it.each([
    ['malformed JSON', 'POST', '/api/v1/lending/taxes', '{"name":'],
    ['a huge number', 'POST', '/api/v1/lending/taxes', '{"ratePercent":1e999}'],
    ['an array for a body', 'POST', '/api/v1/lending/taxes', '[[[[]]]]'],
    ['SQL in an id', 'GET', `/api/v1/lending/loans/${encodeURIComponent("1' OR '1'='1")}`, undefined],
    ['SQL in a search', 'GET', `/api/v1/lending/borrowers?q=${encodeURIComponent("'; DROP TABLE x--")}`, undefined],
    ['an unknown sort field', 'GET', '/api/v1/users?sort=passwordHash:asc', undefined],
    ['an unknown route', 'GET', '/api/v1/nothing/here', undefined],
  ])('%s', async (_name, method, path, text) => {
    const response =
      text === undefined
        ? await admin.raw(method, path)
        : // a body the client helper would not build
          await admin.raw(method, path, { rawBody: text });
    const body = await response.text();
    expect(response.status).toBeLessThan(500);
    expect(body).not.toMatch(LEAKS);
  });

  it('the API names neither its framework nor its version, and is not cached', async () => {
    const response = await admin.raw('GET', '/api/v1/users/me');
    expect(response.headers.get('x-powered-by')).toBeNull();
    expect(response.headers.get('server')).toBeNull();
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('sessions', () => {
  it('end at sign-out: the access token stops working at once', async () => {
    const session = await api.as('auditor');
    expect((await session.get('/api/v1/users/me')).status).toBe(200);
    expect((await session.post('/api/v1/auth/logout', {})).status).toBeLessThan(300);
    expect((await session.get('/api/v1/users/me')).status).toBe(401);
  });

  it('cannot be made up', async () => {
    const [header, payload] = jdoe.token.split('.');
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')) as Record<string, unknown>;
    const forged = [
      `${header}.${Buffer.from(JSON.stringify({ ...claims, sub: randomUUID() })).toString('base64url')}.x`,
      `${Buffer.from('{"alg":"none"}').toString('base64url')}.${payload}.`,
      jdoe.token.slice(0, -4),
      'Bearer',
    ];
    for (const token of forged) {
      expect((await api.call('GET', '/api/v1/users/me', { clientIp: freshIp(), token })).status).toBe(401);
    }
  });

  it('a wrong password and an unknown name read the same', async () => {
    const login = (username: string) =>
      api.call('POST', '/api/v1/auth/login', {
        clientIp: freshIp(),
        body: { username, password: 'Not-The-Password-1!' },
      });
    const [known, unknown] = [await login(DEMO_PHONES.auditor), await login(unique('nobody'))];
    // A number no account signs in with reads the same too.
    const stranger = await login('0799999999');
    expect(stranger.body.error).toEqual(known.body.error);
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toEqual(known.body.error);
  });
});

describe('payments', () => {
  const callback = (body: unknown, headers: Record<string, string> = {}) =>
    api.call<{ httpStatus: number; message: string }>('POST', '/api/v1/lending/payment/callback', {
      clientIp: freshIp(),
      body,
      headers,
    });

  it('a confirmation without the gateway’s authorization books nothing', async () => {
    // Unsigned and unknown: answered like any reference it cannot apply (an unsigned one
    // for a real payment is refused: lending-payments.e2e-spec.ts).
    const reply = await callback({ transactionId: randomUUID(), status: 'SUCCESS', amount: '1000' });
    expect(reply.body.data).toEqual({
      httpStatus: 200,
      message: 'Transaction reference not found or already processed.',
    });
  });

  it('a confirmation of a payment nobody started books nothing', async () => {
    const reply = await callback(
      { transactionId: randomUUID(), paidByNumber: '251911223344', paidAmount: '1000' },
      { authorization: 'Bearer made-up', 'x-lending-authorization': 'Bearer made-up' },
    );
    // The same answer as for one already applied: nothing to probe references with.
    expect(reply.body.data).toEqual({
      httpStatus: 200,
      message: 'Transaction reference not found or already processed.',
    });
  });

  it('the scheduler endpoint refuses a caller without its secret', async () => {
    for (const headers of [{}, { 'x-cron-secret': 'guess' }] as Array<Record<string, string>>) {
      const reply = await api.call('POST', '/api/v1/lending/cron/tick', { clientIp: freshIp(), body: {}, headers });
      expect(reply.status).toBeGreaterThanOrEqual(401);
      expect(reply.status).toBeLessThan(500);
    }
  });
});
