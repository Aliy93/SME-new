/**
 * End-to-end smoke test of SME-new through the browser-facing BFF, the way a
 * browser uses it: cookies, the CSRF double-submit token, staff sign-in, every
 * console and borrower page, the lending BFF routes against the real backend,
 * a maker–checker round trip, a CSV download, the borrower journey (test
 * sign-in, products, apply, repay, document upload, sign-out) and the machine
 * endpoints.
 *
 *   node tools/migration/e2e-smoke.mjs [http://localhost:3000]
 *
 * Needs: backend and frontend running against a database with the AppCore
 * seed (a *_test database is safest: this creates providers, products, loans
 * and borrowers), ALLOW_TEST_LOGIN=true and CBS_SIMULATE=true in backend/.env.
 * Exits non-zero when a check fails.
 */
const base = process.argv[2] ?? 'http://localhost:3000';
let failures = 0;
const ok = (cond, label, detail = '') => {
  if (!cond) failures += 1;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail && !cond ? `  — ${detail}` : ''}`);
};
const short = (value) => JSON.stringify(value)?.slice(0, 200);

class Browser {
  constructor() {
    this.jar = new Map();
  }
  cookieHeader() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** A cookie by its development name (production adds a __Host- prefix). */
  cookie(name) {
    return this.jar.get(`__Host-${name}`) ?? this.jar.get(name);
  }

  store(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /expires=Thu, 01 Jan 1970/i.test(a) || /max-age=0/i.test(a.trim()));
      if (!value || expired) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }
  async request(method, path, { json, headers = {} } = {}) {
    const h = { cookie: this.cookieHeader(), origin: base, 'x-requested-with': 'appcore', ...headers };
    if (method !== 'GET') h['x-csrf-token'] = decodeURIComponent(this.cookie('appcore.csrf') ?? '');
    let body;
    if (json !== undefined) {
      body = JSON.stringify(json);
      h['content-type'] = 'application/json';
    }
    const res = await fetch(base + path, { method, headers: h, body, redirect: 'manual' });
    this.store(res);
    return res;
  }
  async page(path) {
    const res = await this.request('GET', path);
    const html = res.status === 200 ? await res.text() : '';
    return { status: res.status, location: res.headers.get('location'), html };
  }
  /** A BFF call: the AppCore envelope. */
  async api(method, path, opts) {
    const res = await this.request(method, path, opts);
    const text = await res.text();
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: res.status, body, data: body?.data, error: body?.error, headers: res.headers };
  }
}

const brokenPage = (html) =>
  /Application error|Internal Server Error|Unhandled Runtime Error|__next_error__/i.test(html);
const unique = (prefix) => `${prefix}${Date.now().toString(36).toUpperCase()}`;

/** The password the demo users were seeded with (SEED_PASSWORD, see backend/prisma/seed.ts). */
const PASSWORD = process.env.SEED_PASSWORD;
if (!PASSWORD) {
  console.error('Set SEED_PASSWORD to the password the demo users were seeded with.');
  process.exit(2);
}

async function signIn(username, password = PASSWORD) {
  const b = new Browser();
  await b.page('/login');
  const r = await b.api('POST', '/api/auth/login', { json: { username, password } });
  ok(r.status === 200, `sign in as ${username}`, `${r.status} ${short(r.error)}`);
  return b;
}

async function approveAs(checker, approvalId, label) {
  const r = await checker.api('POST', `/api/approvals/${approvalId}/approve`, { json: { comment: 'smoke' } });
  ok(r.status === 200 && r.data?.status === 'APPROVED', label, `${r.status} ${short(r.error ?? r.data)}`);
}

// ── Staff console pages ─────────────────────────────────────────────────────
// Staff sign in with their mobile number: the seeded admin (backend/prisma/demo-accounts.ts).
const admin = await signIn('0911000010');
const approver = await signIn('0911000018');
const pages = [
  '/admin', '/admin/applications', '/admin/loans', '/admin/disbursements', '/admin/repayments',
  '/admin/borrowers', '/admin/documents', '/admin/notifications', '/admin/notifications?tab=log',
  '/admin/providers', '/admin/products', '/admin/products/new', '/admin/products/eligibility-lists',
  '/admin/credit-scoring', '/admin/document-types', '/admin/taxes', '/admin/accounting',
  '/admin/accounting?tab=journals', '/admin/accounting?tab=trial-balance', '/admin/accounting?tab=verification',
  '/admin/reports', '/admin/reports?tab=aging', '/admin/reports?tab=regulatory', '/admin/staff',
  '/approvals', '/settings?tab=lending',
];
for (const path of pages) {
  const p = await admin.page(path);
  ok(p.status === 200 && !brokenPage(p.html), `page ${path}`, p.status === 200 ? 'error page rendered' : `status ${p.status} → ${p.location}`);
}

// ── Catalogue through the BFF, under maker–checker ─────────────────────────
const code = unique('SMK').slice(0, 20);
const provider = await admin.api('POST', '/api/lending/providers', {
  json: { code, name: `Smoke Lender ${code}` },
  headers: { 'x-change-reason': encodeURIComponent('Smoke test') },
});
ok(provider.status === 202 && provider.data?.approvalId, 'request a provider (maker) → 202 with a ticket', `${provider.status} ${short(provider.error)}`);
const self = await admin.api('POST', `/api/approvals/${provider.data?.approvalId}/approve`, { json: {} });
ok(self.status === 403, 'the maker cannot approve their own request', `${self.status}`);
const detail = await approver.api('GET', `/api/approvals/${provider.data?.approvalId}`);
ok(detail.status === 200 && detail.data?.presentation?.rows?.length > 0, 'the checker sees labelled rows (presentation)', `${detail.status}`);
await approveAs(approver, provider.data?.approvalId, 'checker approves the provider');
const providers = await admin.api('GET', '/api/lending/providers');
const providerId = providers.data?.find?.((p) => p.code === code)?.id;
ok(Boolean(providerId), 'the approved provider is listed');
const providerPage = await admin.page(`/admin/providers/${providerId}`);
ok(providerPage.status === 200 && !brokenPage(providerPage.html), 'page /admin/providers/<id>');

const capital = await admin.api('POST', '/api/lending/accounting/capital', {
  json: { providerId, direction: 'INJECT', amount: '50000.00', reference: unique('CAP') },
});
const capitalReview = await approver.api('GET', `/api/approvals/${capital.data?.approvalId}`);
const subjectHref = capitalReview.data?.presentation?.subject?.href;
const subjectPage = subjectHref ? await approver.page(subjectHref) : { status: 0, html: '' };
ok(subjectPage.status === 200 && !brokenPage(subjectPage.html), 'the link on a request opens the record it is about', `${subjectPage.status} ${subjectHref}`);
await approveAs(approver, capital.data?.approvalId, 'capital injection approved');
const overview = await admin.api('GET', `/api/lending/accounting/overview?providerId=${providerId}`);
ok(overview.data?.funds?.cash === 5_000_000, 'the fund shows the capital (minor units)', short(overview.data));

const product = await admin.api('POST', '/api/lending/products', {
  json: {
    providerId, code, name: `Smoke loan ${code}`, description: 'Smoke test product.',
    minAmount: '500', maxAmount: '20000', durationDays: 30, installmentCount: 1,
    serviceFeeType: 'PERCENT', serviceFeeValue: '2', interestType: 'PERCENT_DAILY', interestValue: '0.1',
    interestBasis: 'SIMPLE', accrueInterestAfterMaturity: false, penaltyRules: [], requiresScoring: false,
  },
});
ok(product.status === 202, 'request a product', `${product.status} ${short(product.error)}`);
await approveAs(approver, product.data?.approvalId, 'product approved (draft)');
const productList = await admin.api('GET', '/api/lending/products');
const productId = productList.data?.find?.((p) => p.code === code)?.id;
const activate = await admin.api('POST', `/api/lending/products/${productId}/status`, { json: { status: 'ACTIVE' } });
await approveAs(approver, activate.data?.approvalId, 'product activated');
for (const path of [`/admin/products/${productId}`, `/admin/products/${productId}/edit`]) {
  const p = await admin.page(path);
  ok(p.status === 200 && !brokenPage(p.html), `page ${path.replace(productId, '<id>')}`);
}
const invalid = await admin.api('POST', '/api/lending/taxes', { json: { name: '', ratePercent: 'abc' } });
ok(invalid.status === 400 && invalid.error?.code === 'VALIDATION_FAILED', 'an invalid tax rule is refused with field issues', `${invalid.status}`);

// CSRF: a state-changing call without the token is refused.
const noCsrf = await fetch(`${base}/api/lending/taxes`, {
  method: 'POST',
  headers: { cookie: admin.cookieHeader(), 'content-type': 'application/json', origin: base },
  body: '{}',
});
ok(noCsrf.status === 403, 'POST without CSRF token is refused', `status ${noCsrf.status}`);

// ── Borrower app ────────────────────────────────────────────────────────────
const borrower = new Browser();
const localPhone = `091${String(Date.now()).slice(-7)}`;
const noSession = await borrower.page('/home');
ok(noSession.status === 307 && /\/connect/.test(noSession.location ?? ''), 'borrower without a session is sent to /connect', `${noSession.status} → ${noSession.location}`);
const connectPage = await borrower.page('/connect?test=1');
ok(connectPage.status === 200 && !brokenPage(connectPage.html), 'connect page renders');
await borrower.page('/connect?test=1');
const login = await borrower.api('POST', '/api/app/auth/test-login', { json: { phone: localPhone, fullName: 'Smoke Borrower' } });
ok(login.status === 200 && borrower.cookie('sme.borrower') !== undefined, 'test sign-in sets the sealed session cookie', `${login.status} ${short(login.error)}`);
ok(!login.body?.meta?.borrowerSession, 'the session token never reaches the browser');
for (const path of ['/home', '/loans', '/applications', '/me', `/products/${productId}`]) {
  const p = await borrower.page(path);
  ok(p.status === 200 && !brokenPage(p.html), `borrower page ${path.replace(productId, '<id>')}`, `status ${p.status} → ${p.location}`);
}
const me = await borrower.api('GET', '/api/app/me');
ok(me.status === 200 && me.data?.isTest === true, 'borrower /me through the BFF', `${me.status}`);

// The bank's documents, given and approved, so the borrower may apply.
const documents = await borrower.api('GET', '/api/app/documents');
for (const item of documents.data ?? []) {
  if (item.providerName !== null || item.satisfied) continue;
  const png = Buffer.from('%PDF-1.4\n% smoke\n%%EOF\n').toString('base64');
  const sent = await borrower.api('POST', '/api/app/documents', {
    json: {
      documentTypeId: item.typeId,
      ...(item.kind === 'TEXT' ? { value: '0012345678' } : { file: { name: 'scan.pdf', content: png } }),
      ...(item.requiresExpiry ? { expiresOn: '2099-12-31' } : {}),
    },
  });
  ok(sent.status === 200, `borrower gives "${item.name}"`, `${sent.status} ${short(sent.error)}`);
  const decided = await admin.api('POST', `/api/lending/documents/${sent.data?.id}/decision`, { json: { decision: 'APPROVE' } });
  ok(decided.status === 200, `staff approve "${item.name}"`, `${decided.status} ${short(decided.error)}`);
}

const accounts = await borrower.api('GET', '/api/app/accounts');
let accountNumber = accounts.data?.[0]?.accountNumber;
if (!accountNumber) {
  await borrower.api('POST', '/api/app/accounts/refresh');
  accountNumber = (await borrower.api('GET', '/api/app/accounts')).data?.[0]?.accountNumber;
}
ok(Boolean(accountNumber), 'the borrower has a verified account');
const eligibility = await borrower.api('GET', `/api/app/products/${productId}/eligibility`);
ok(eligibility.data?.eligible === true, 'eligible for the product', short(eligibility.data ?? eligibility.error));
const quote = await borrower.api('POST', `/api/app/products/${productId}/quote`, { json: { amount: '1000' } });
ok(quote.status === 200 && quote.data?.fee === 2000, 'quote through the BFF (minor units)', short(quote.data ?? quote.error));
const applied = await borrower.api('POST', '/api/app/applications', { json: { productId, amount: '1000', accountNumber } });
ok(applied.data?.status === 'DISBURSED', 'apply → disbursed at once (simulated core banking)', `${applied.status} ${short(applied.data ?? applied.error)}`);
const loanId = applied.data?.loanId;
const loanPage = await borrower.page(`/loans/${loanId}`);
ok(loanPage.status === 200 && !brokenPage(loanPage.html), 'borrower page /loans/<id>');
const repaid = await borrower.api('POST', `/api/app/loans/${loanId}/repay`, { json: { amount: '100' } });
ok(repaid.data?.status === 'COMPLETED', 'test repayment completes', short(repaid.data ?? repaid.error));
const staffLoan = await admin.api('GET', `/api/lending/loans/${loanId}`);
ok(staffLoan.data?.repayments?.[0]?.channel === 'TEST', 'staff see the repayment on the loan');
for (const path of [`/admin/loans/${loanId}`, `/admin/borrowers/${staffLoan.data?.borrower?.id}`]) {
  const p = await admin.page(path);
  ok(p.status === 200 && !brokenPage(p.html), `page ${path.replace(/\/[a-z0-9]{20,}$/, '/<id>')}`);
}
const verification = await admin.api('GET', `/api/lending/accounting/verification?providerId=${providerId}`);
ok(Array.isArray(verification.data) && verification.data.every((c) => c.ok), 'the provider ledger verifies', short(verification.data?.filter?.((c) => !c.ok)));

// CSV through the BFF: a file download, not an envelope.
const csv = await admin.request('GET', '/api/lending/reports/export?report=portfolio');
const csvText = await csv.text();
ok(csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type') ?? '') && csvText.includes('Provider'), 'portfolio CSV export', `${csv.status} ${csv.headers.get('content-type')}`);

const logout = await borrower.api('POST', '/api/app/auth/logout');
ok(logout.status === 200 && borrower.cookie('sme.borrower') === undefined, 'borrower sign-out clears the cookie', `${logout.status}`);
const afterLogout = await borrower.page('/home');
ok(afterLogout.status === 307, 'and the app sends them to /connect again');

// ── Access ──────────────────────────────────────────────────────────────────
const jdoe = await signIn('0911000001');
const denied = await jdoe.page('/admin/loans');
ok(denied.status === 307 && /forbidden/.test(denied.location ?? ''), 'user without lending rights is sent to /forbidden', `${denied.status} → ${denied.location}`);
const deniedApi = await jdoe.api('GET', '/api/lending/loans');
ok(deniedApi.status === 403, 'and the lending API refuses them', `status ${deniedApi.status}`);

// ── Machines ────────────────────────────────────────────────────────────────
const cron = await fetch(`${base}/api/cron/tick`, { method: 'POST', headers: { 'x-cron-secret': 'wrong' } });
ok(cron.status === 403, 'cron tick refuses a wrong secret', `status ${cron.status}`);
for (const path of ['/api/payment/callback', '/api/payment-callback']) {
  const callback = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ txnRef: 'nope' }) });
  const body = await callback.json().catch(() => null);
  ok(callback.status === 401 && body?.message === 'Authorization header is missing.', `${path} answers the gateway with { message }`, `${callback.status} ${short(body)}`);
}

console.log(`\n${failures === 0 ? 'All checks passed.' : `${failures} check(s) failed.`}`);
process.exitCode = failures ? 1 : 0;
