#!/usr/bin/env node
/**
 * Stress test of SME Lending: many borrowers and staff at once against the
 * compiled backend, then proof that the money is still right.
 *
 *   cd backend && npm run test:stress -- [options]
 *
 * It never touches the database in backend/.env. It creates (or reuses) a
 * throwaway database on the same server — sme_new_stress_test unless
 * --database or STRESS_DATABASE_URL says otherwise; the name must end in
 * _test, _ci or _e2e — applies the migrations, loads the development seed
 * with a password made up for the run, and starts dist/main.js against it.
 * The backend runs with the core-banking simulator, and nothing leaves the
 * machine: the super app, its payment gateway and the SMS provider are a
 * stand-in on 127.0.0.1, e-mail is only logged.
 *
 *   onboarding       borrowers sign in through the super app, load their
 *                    accounts and give the bank's documents (staff approve)
 *   capital storm    every borrower applies at the same moment to a lender
 *                    whose capital covers 70% of them
 *   double apply     those turned away apply twice at once to another lender
 *   repayment storm  wallet repayments; the gateway sends each confirmation
 *                    several times at once, fails some, reports a wrong amount
 *                    for some and never confirms some; then some pay off
 *   double tap       borrowers start two wallet payments at the same moment
 *   ramp             borrower and staff journeys at rising rates until p95 or
 *                    errors pass a limit
 *
 * A maintenance pass (accrual, payment expiry) runs throughout, as often as
 * in production (WORKER_INTERVAL_SECONDS). Afterwards: each lender's books and the whole book balance, the
 * audit chain is intact, every payment was booked exactly once, the capital
 * was never over-committed, nobody got a 5xx; and SQL Server's deadlocks and
 * lock waits during the run.
 *
 * Exit code 0: every check passed. 1: a check failed. 2: refused to run.
 * The report (JSON) and the backend's log go to backend/storage/stress/.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  cli,
  counterDelta,
  loansOf,
  manualRepayments,
  openDatabase,
  serverCounters,
  topStatements,
  walletPayments,
} from './lib/checks.mjs';
import { Api, Borrower, serviceIdentity, Staff } from './lib/client.mjs';
import { confirmPayment, GATEWAY, startGateway } from './lib/gateway.mjs';
import {
  backendRoot,
  bffTimeoutMs,
  ensureBuilt,
  freePort,
  prepareDatabase,
  readDotEnv,
  Refusal,
  startBackend,
  stressDatabase,
} from './lib/harness.mjs';
import {
  duration,
  int,
  isError,
  Metrics,
  money,
  ms,
  opTable,
  statusText,
  table,
} from './lib/metrics.mjs';

const USAGE = `Usage: npm run test:stress -- [options]

  --borrowers <n>      borrowers in the bursts (120; --quick: 30)
  --repayments <n>     wallet repayments per borrower in the storm, 1-6 (3; --quick: 2)
  --copies <n>         copies of each gateway confirmation, sent at once (3)
  --ramp <list>        journeys per second at each ramp step (2,4,8,16; --quick: 2,4)
  --step <seconds>     length of each ramp step (30; --quick: 10)
  --max-p95 <ms>       a ramp step slower than this at p95 ends the ramp (2000)
  --max-errors <pct>   a ramp step with more errors than this ends the ramp (5)
  --pool <n>           DATABASE_POOL_MAX of the backend under test (backend/.env, else 10)
  --rcsi on|off        set READ_COMMITTED_SNAPSHOT on the stress database first
  --database <name>    the throwaway database (sme_new_stress_test)
  --fresh              drop and recreate it first, so runs start alike
  --gateway-ips <n>    addresses the gateway calls back from (32)
  --gateway-latency <ms>  the stand-in gateway's response time (0)
  --maintenance <s>    seconds between maintenance passes (WORKER_INTERVAL_SECONDS, else 60)
  --quick              a short run
  -h, --help           this text

STRESS_DATABASE_URL (a full sqlserver:// URL) replaces --database.`;

// ── Options ────────────────────────────────────────────────────────────────

let options;
try {
  ({ values: options } = parseArgs({
    options: {
      borrowers: { type: 'string' },
      repayments: { type: 'string' },
      copies: { type: 'string' },
      ramp: { type: 'string' },
      step: { type: 'string' },
      'max-p95': { type: 'string' },
      'max-errors': { type: 'string' },
      pool: { type: 'string' },
      rcsi: { type: 'string' },
      database: { type: 'string' },
      fresh: { type: 'boolean' },
      'gateway-ips': { type: 'string' },
      'gateway-latency': { type: 'string' },
      maintenance: { type: 'string' },
      quick: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  }));
} catch (error) {
  console.error(`${error.message}\n\n${USAGE}`);
  process.exit(2);
}
if (options.help) {
  console.log(USAGE);
  process.exit(0);
}

function number(name, fallback, min, max) {
  const value = options[name];
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new Refusal(`--${name} must be a number from ${min} to ${max}.`);
  return n;
}

// ── Run ────────────────────────────────────────────────────────────────────

const metrics = new Metrics();
const checks = [];
/**
 * `money`: must hold whatever the load (books, exactly once, capital).
 * `load`: how the system stood up to this load, on this machine.
 */
const check = (level, title, detail = '', group = 'money') =>
  checks.push({ group, level, title, detail });
let cleanup = async () => {};

process.on('SIGINT', () => {
  console.log('\nInterrupted: stopping the backend…');
  cleanup().finally(() => process.exit(130));
});

try {
  process.exitCode = await main();
} catch (error) {
  await cleanup();
  if (error instanceof Refusal) {
    console.error(`\n✖ ${error.message}`);
    process.exitCode = 2;
  } else {
    console.error(`\n✖ The stress test stopped: ${error.stack ?? error}`);
    process.exitCode = 1;
  }
}

async function main() {
  const quick = Boolean(options.quick);
  const settings = {
    borrowers: number('borrowers', quick ? 30 : 120, 4, 5000),
    // Ten wallet payments per borrower per five minutes is the server's limit:
    // the storm, the pay-off and the double tap must fit in it.
    repayments: number('repayments', quick ? 2 : 3, 1, 6),
    copies: number('copies', 3, 1, 10),
    ramp: (options.ramp ?? (quick ? '2,4' : '2,4,8,16')).split(',').map(Number),
    stepSeconds: number('step', quick ? 10 : 30, 5, 3600),
    maxP95: number('max-p95', 2000, 10, 600_000),
    maxErrors: number('max-errors', 5, 0, 100),
    pool: options.pool === undefined ? null : number('pool', 10, 1, 200),
    rcsi: options.rcsi ?? null,
    database: options.database ?? 'sme_new_stress_test',
    fresh: Boolean(options.fresh),
    gatewayIps: number('gateway-ips', 32, 1, 250),
    gatewayLatency: number('gateway-latency', 0, 0, 30_000),
  };
  if (settings.ramp.some((r) => !Number.isFinite(r) || r <= 0 || r > 500)) {
    throw new Refusal(
      '--ramp lists journeys per second, e.g. 2,4,8,16 (each above 0, at most 500).',
    );
  }
  if (settings.rcsi && !['on', 'off'].includes(settings.rcsi))
    throw new Refusal('--rcsi is on or off.');

  // ── Environment ──────────────────────────────────────────────────────────
  const dotenv = readDotEnv();
  const db = stressDatabase(dotenv, settings.database);
  const identity = serviceIdentity(dotenv);
  const runTag = Date.now().toString(36).toUpperCase();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = path.join(backendRoot, 'storage', 'stress');
  mkdirSync(outDir, { recursive: true });
  const files = {
    report: path.join(outDir, `stress-${stamp}.json`),
    backendLog: path.join(outDir, `stress-${stamp}.backend.log`),
    setupLog: path.join(outDir, `stress-${stamp}.setup.log`),
  };

  const gateway = await startGateway({ latencyMs: settings.gatewayLatency });
  const port = await freePort();
  const cronSecret = randomBytes(24).toString('base64url');
  const seedPassword = `Aa1!${randomBytes(18).toString('base64url')}`;
  const offsetMinutes =
    Number(process.env.BUSINESS_UTC_OFFSET_MINUTES ?? dotenv.BUSINESS_UTC_OFFSET_MINUTES ?? 180) ||
    180;
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: db.url,
    PORT: String(port),
    LOG_LEVEL: 'warn',
    LOG_PRETTY: 'false',
    LOG_STREAM: 'stdout',
    SWAGGER_ENABLED: 'false',
    ...(settings.pool ? { DATABASE_POOL_MAX: String(settings.pool) } : {}),
    // Staff stay signed in for the whole run.
    JWT_ACCESS_TTL_SECONDS: '3600',
    PAYLOAD_ENCRYPTION_MODE: 'optional',
    ALLOW_TEST_LOGIN: 'true',
    CBS_SIMULATE: 'true',
    // The run drives maintenance itself, at a known pace.
    LENDING_MAINTENANCE_JOB: 'false',
    CRON_SECRET: cronSecret,
    BUSINESS_DATE_OVERRIDE: '',
    // The super app and its gateway: the stand-in.
    TOKEN_VALIDATION_API_URL: gateway.validateUrl,
    PAYMENT_URL: gateway.payUrl,
    NIB_PAYMENT_URL: gateway.payUrl,
    PAYMENT_KEY: GATEWAY.key,
    NIB_PAYMENT_KEY: GATEWAY.key,
    ACCOUNT_NO: GATEWAY.accountNo,
    COMPANY_NAME: GATEWAY.companyName,
    CALLBACK_URL: GATEWAY.callbackUrl,
    PAYMENT_CALLBACK_STRICT: 'true',
    // Nothing leaves this machine: SMS go to the stand-in; no e-mail, bank or identity provider.
    MAIL_TRANSPORT: 'log',
    SMTP_HOST: '',
    SMS_API_URL: gateway.smsUrl,
    SMS_URL: gateway.smsUrl,
    SMS_API_KEY: '',
    CBS_ACCOUNTS_URL: '',
    EXTERNAL_API_URL: '',
    CBS_DISBURSEMENT_URL: '',
    EXTERNAL_DISBURSEMENT_URL: '',
    CBS_CUSTOMER_INFO_URL: '',
    EXTERNAL_CUSTOMER_INFO_URL: '',
    CBS_STATEMENT_URL: '',
    EXTERNAL_STATEMENT_URL: '',
    CORE_BANKING_ADAPTER: 'mock',
    CORE_BANKING_BASE_URL: '',
    OIDC_ENABLED: 'false',
    PASSWORD_BREACH_CHECK: 'false',
    AUDIT_FALLBACK_DIR: './storage/stress/audit-fallback',
    DOCUMENTS_DIR: './storage/stress/documents',
  };
  const pool =
    settings.pool ?? (Number(process.env.DATABASE_POOL_MAX ?? dotenv.DATABASE_POOL_MAX) || 10);
  const maintenanceSeconds = number(
    'maintenance',
    Number(process.env.WORKER_INTERVAL_SECONDS ?? dotenv.WORKER_INTERVAL_SECONDS) || 60,
    5,
    3600,
  );

  console.log('SME Lending stress test\n');
  ensureBuilt((text) => console.log(text));
  process.stdout.write(
    `▸ Database ${db.database} on ${db.server}${settings.fresh ? ' (recreated)' : ''}: migrations and seed… `,
  );
  const setupLog = createWriteStream(files.setupLog);
  let server;
  try {
    server = await prepareDatabase({
      ...db,
      fresh: settings.fresh,
      rcsi: settings.rcsi,
      env,
      seedPassword,
      log: setupLog,
    });
  } finally {
    await new Promise((resolve) => setupLog.end(resolve));
  }
  console.log(
    `done. ${server.edition}, ${server.version}, ${server.cpus} CPUs, READ_COMMITTED_SNAPSHOT ${server.rcsi ? 'on' : 'off'}.`,
  );

  process.stdout.write(
    `▸ Backend: dist/main.js on :${port}, database pool ${pool}, maintenance every ${maintenanceSeconds} s… `,
  );
  const backend = await startBackend({ env, port, logPath: files.backendLog });
  console.log(`ready in ${(backend.readyMs / 1000).toFixed(1)} s.`);
  const api = new Api({ baseUrl: backend.url, identity, metrics });
  const sqlDb = await openDatabase(db.url);
  const timers = [];
  cleanup = async () => {
    for (const t of timers) clearInterval(t);
    await backend.stop().catch(() => {});
    await gateway.close().catch(() => {});
    await sqlDb.close().catch(() => {});
    cleanup = async () => {};
  };
  const before = await serverCounters(sqlDb);

  // ── Who and where ────────────────────────────────────────────────────────
  const staffIps = Array.from({ length: 20 }, (_, i) => `10.20.1.${i + 1}`);
  const gatewayIps = Array.from({ length: settings.gatewayIps }, (_, i) => `10.30.0.${i + 1}`);
  const pick = (list) => list[randomInt(0, list.length)];
  const staffIp = () => pick(staffIps);
  const today = () => new Date(Date.now() + offsetMinutes * 60_000).toISOString().slice(0, 10);
  const phoneBase = randomInt(10_000_000, 90_000_000);
  const borrowers = [];
  let created = 0;
  function newBorrower() {
    const index = created++;
    const phone = `2519${String((phoneBase + index) % 100_000_000).padStart(8, '0')}`;
    const token = `stress-${runTag}-${phone}`.toLowerCase();
    gateway.register(token, phone);
    const ip = `10.${100 + Math.floor(index / 65_025)}.${Math.floor(index / 255) % 255}.${(index % 255) + 1}`;
    const b = new Borrower(api, { index, phone, token, ip });
    b.initiations = [];
    return b;
  }

  /** Wallet payments the gateway was told to confirm, fail or ignore: what must be on the books. */
  const expected = new Map();
  /** Repayments staff recorded and a checker approved, by reference. */
  const manual = new Map();
  const loans = [];
  const addLoan = (b, id, providerId, productId) => {
    const loan = { id, providerId, productId, status: 'ACTIVE', borrower: b };
    b.loans.push(loan);
    loans.push(loan);
    return loan;
  };

  // ── Setup: lenders, capital and products, through maker–checker ──────────
  // Staff sign in with their mobile number: the seeded admin and approver (prisma/demo-accounts.ts).
  const admin = await new Staff(api, '0911000010', seedPassword, '10.20.0.1').signIn();
  const approver = await new Staff(api, '0911000018', seedPassword, '10.20.0.2').signIn();
  async function makeAndCheck(label, route, body, what) {
    const asked = await admin.post(label, route, body);
    if (asked.status !== 202)
      throw new Error(`${what}: ${asked.status} ${JSON.stringify(asked.error ?? asked.failure)}`);
    const decided = await approver.post(
      'staff.approve',
      `/api/v1/approvals/${asked.data.approvalId}/approve`,
      { comment: 'Stress test' },
    );
    if (decided.data?.status !== 'APPROVED')
      throw new Error(`${what}: not approved: ${JSON.stringify(decided.error ?? decided.data)}`);
  }
  async function newProvider(code, capitalCents) {
    await makeAndCheck(
      'staff.provider',
      '/api/v1/lending/providers',
      { code, name: `Stress lender ${code}` },
      `provider ${code}`,
    );
    const list = await admin.get('staff.providers', '/api/v1/lending/providers');
    const id = list.data?.find?.((p) => p.code === code)?.id;
    if (!id) throw new Error(`Provider ${code} is not listed after approval.`);
    await makeAndCheck(
      'staff.capital',
      '/api/v1/lending/accounting/capital',
      {
        providerId: id,
        direction: 'INJECT',
        amount: (capitalCents / 100).toFixed(2),
        reference: `CAP${code}`,
      },
      `capital for ${code}`,
    );
    return id;
  }
  async function newProduct(providerId, code, allowConcurrentLoans) {
    // Saved as a draft at once; its activation (below) is what a checker approves.
    const draft = await admin.post(
      'staff.product',
      '/api/v1/lending/products',
      {
        providerId,
        code,
        name: `Stress loan ${code}`,
        description: 'Stress test: daily interest, no review, no scoring.',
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
        requiresReview: false,
        allowConcurrentLoans,
        documentTypeIds: [],
      },
    );
    if (draft.status !== 201)
      throw new Error(`product ${code}: ${draft.status} ${JSON.stringify(draft.error ?? draft.failure)}`);
    const list = await admin.get('staff.products', '/api/v1/lending/products');
    const id = list.data?.find?.((p) => p.code === code)?.id;
    if (!id) throw new Error(`Product ${code} is not listed after approval.`);
    await makeAndCheck(
      'staff.product-status',
      `/api/v1/lending/products/${id}/status`,
      { status: 'ACTIVE' },
      `activating ${code}`,
    );
    return id;
  }

  const LOAN = 100_000; // 1,000.00 per loan in the capital storm
  const fundedLoans = Math.floor(settings.borrowers * 0.7);
  const stormCapital = fundedLoans * LOAN;
  process.stdout.write('▸ Setup: two lenders, three products, maker–checker… ');
  const stormProvider = await newProvider(`ST${runTag}A`, stormCapital);
  const mainProvider = await newProvider(`ST${runTag}B`, 5_000_000_000);
  const stormProduct = await newProduct(stormProvider, `SP${runTag}A`, false);
  const singleProduct = await newProduct(mainProvider, `SP${runTag}B`, false);
  const rampProduct = await newProduct(mainProvider, `SP${runTag}C`, true);
  const providers = [stormProvider, mainProvider];
  console.log(
    `done (capital ${money(stormCapital)} for ${fundedLoans} loans of ${money(LOAN)}, and ${money(5_000_000_000)}).`,
  );

  // ── Background: maintenance every 6 s, readiness every second ────────────
  const health = new Map();
  timers.push(
    setInterval(async () => {
      const phase = metrics.current.name;
      const reply = await api.call(null, 'GET', '/health/ready');
      if (!health.has(phase)) health.set(phase, { durations: [], failures: 0 });
      const h = health.get(phase);
      h.durations.push(reply.ms);
      if (reply.status !== 200) h.failures += 1;
    }, 1000),
  );
  let ticking = false;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await api.call('cron.tick', 'POST', '/api/v1/lending/cron/tick', {
        ip: '10.40.0.1',
        headers: { 'x-cron-secret': cronSecret },
      });
    } finally {
      ticking = false;
    }
  };
  timers.push(setInterval(tick, maintenanceSeconds * 1000));

  // ── Borrower steps ───────────────────────────────────────────────────────
  async function giveDocuments(b) {
    const list = await b.call('borrower.documents', 'GET', '/documents');
    for (const item of list.data ?? []) {
      if (item.providerName !== null || item.satisfied) continue;
      const sent = await b.call('borrower.document-upload', 'POST', '/documents', {
        documentTypeId: item.typeId,
        ...(item.kind === 'TEXT'
          ? { value: '0012345678' }
          : {
              file: {
                name: 'scan.pdf',
                content: Buffer.from('%PDF-1.4\n% stress\n%%EOF\n').toString('base64'),
              },
            }),
        ...(item.requiresExpiry ? { expiresOn: '2099-12-31' } : {}),
      });
      if (sent.status === 200) {
        await admin.post(
          'staff.document-decision',
          `/api/v1/lending/documents/${sent.data.id}/decision`,
          { decision: 'APPROVE' },
          { ip: staffIp() },
        );
      }
    }
  }

  async function onboard(b) {
    await b.connect();
    let accounts = await b.call('borrower.accounts', 'GET', '/accounts');
    if (!accounts.data?.length) {
      await b.call('borrower.accounts-refresh', 'POST', '/accounts/refresh');
      accounts = await b.call('borrower.accounts', 'GET', '/accounts');
    }
    b.accountNumber = accounts.data?.[0]?.accountNumber ?? null;
    await giveDocuments(b);
    await b.call('borrower.home', 'GET', '/home');
    await b.call('borrower.products', 'GET', '/products');
  }

  const recentStarts = (b) => b.initiations.filter((t) => Date.now() - t < 300_000).length;

  /** Starts a wallet payment; with `fault` 'abandon' the borrower never enters the PIN. */
  async function startPayment(b, loan, amount, label = 'borrower.repay') {
    b.initiations.push(Date.now());
    return b.call(label, 'POST', `/loans/${loan.id}/repay`, { amount });
  }

  /**
   * The gateway confirms (or fails) the payment while the borrower's screen
   * waits on it, asking every two seconds as the app does (usePaymentStatus
   * in the borrower app), until it settles or the gateway has given up.
   */
  async function settle(b, loan, transactionId, fault) {
    const want = { kind: fault ?? 'paid', loanId: loan.id, accepted: false };
    expected.set(transactionId, want);
    let gatewayDone = false;
    const waiting = (async () => {
      for (;;) {
        await sleep(2_000);
        const last = gatewayDone;
        const reply = await b.call(
          'borrower.payment-status',
          'GET',
          `/payments/${encodeURIComponent(transactionId)}`,
        );
        const status = reply.data?.status;
        if ((status && status !== 'PENDING') || last) return status ?? `HTTP ${reply.status}`;
      }
    })();
    await sleep(randomInt(0, 200));
    const confirmation = await confirmPayment(api, gateway, transactionId, {
      copies: settings.copies,
      fault,
      ips: gatewayIps,
    });
    gatewayDone = true;
    want.accepted = confirmation.accepted;
    // Turned away every time: the payment stays open until it expires, and blocks the next.
    if (!confirmation.accepted) b.blockedUntil = Date.now() + 135_000;
    return { answers: confirmation.answers, final: await waiting };
  }

  async function pay(b, loan, amount, fault) {
    const started = await startPayment(b, loan, amount);
    if (started.status !== 200) return { started };
    const transactionId = started.data.transactionId;
    if (fault === 'abandon') {
      expected.set(transactionId, { kind: 'abandon', loanId: loan.id });
      b.blockedUntil = Date.now() + 135_000;
      return { started, transactionId };
    }
    return { started, transactionId, ...(await settle(b, loan, transactionId, fault)) };
  }

  async function inBatches(items, size, work) {
    let next = 0;
    const results = new Array(items.length);
    await Promise.all(
      Array.from({ length: Math.min(size, items.length) }, async () => {
        while (next < items.length) {
          const i = next++;
          try {
            results[i] = await work(items[i], i);
          } catch (error) {
            results[i] = { error };
          }
        }
      }),
    );
    return results;
  }

  // ── Phase: onboarding ────────────────────────────────────────────────────
  metrics.begin('onboarding');
  const phaseStarted = (name) => {
    process.stdout.write(`▸ ${name}`);
    return performance.now();
  };
  const took = (t0) => `${((performance.now() - t0) / 1000).toFixed(1)} s`;
  let t0 = phaseStarted(`Onboarding ${settings.borrowers} borrowers, 50 at a time… `);
  const cohort = Array.from({ length: settings.borrowers }, () => newBorrower());
  const onboarded = await inBatches(cohort, 50, (b) => onboard(b));
  const ready = cohort.filter((b, i) => !onboarded[i]?.error && b.accountNumber);
  borrowers.push(...ready);
  console.log(`${ready.length} ready in ${took(t0)}.`);
  if (ready.length < cohort.length) {
    const first = onboarded.find((r) => r?.error)?.error;
    check(
      'FAIL',
      'Every borrower could sign in and load their accounts',
      `${cohort.length - ready.length} could not${first ? `: ${first.message}` : ''}`,
      'load',
    );
  }

  // ── Phase: capital storm ─────────────────────────────────────────────────
  metrics.begin('capital storm');
  t0 = phaseStarted(`Capital storm: ${ready.length} applications at the same moment… `);
  const storm = await Promise.all(
    ready.map((b) =>
      b.call('borrower.apply', 'POST', '/applications', {
        productId: stormProduct,
        amount: '1000',
        accountNumber: b.accountNumber,
      }),
    ),
  );
  const outcome = { funded: 0, noFunds: 0, busy: 0, other: 0, otherMessages: new Map() };
  const turnedAway = [];
  storm.forEach((reply, i) => {
    if (reply.status === 200 && reply.data?.status === 'DISBURSED' && reply.data.loanId) {
      outcome.funded += 1;
      addLoan(ready[i], reply.data.loanId, stormProvider, stormProduct);
      return;
    }
    turnedAway.push(ready[i]);
    const message = reply.error?.message ?? reply.failure ?? reply.data?.status ?? '';
    if (reply.status === 409 && /fund/i.test(message)) outcome.noFunds += 1;
    else if (reply.status === 503) outcome.busy += 1;
    else {
      outcome.other += 1;
      const key = `${reply.status} ${message}`.slice(0, 140);
      outcome.otherMessages.set(key, (outcome.otherMessages.get(key) ?? 0) + 1);
    }
  });
  const stormFunds =
    (
      await admin.get(
        'staff.funds',
        `/api/v1/lending/accounting/overview?providerId=${stormProvider}`,
      )
    ).data?.funds ?? {};
  console.log(
    `${outcome.funded} disbursed, ${outcome.noFunds} refused for funds, ${outcome.busy} busy, ${outcome.other} other — ${took(t0)}.`,
  );

  // ── Phase: double apply ──────────────────────────────────────────────────
  metrics.begin('double apply');
  const doubleApply = { borrowers: 0, both: 0, one: 0, none: 0 };
  if (turnedAway.length) {
    t0 = phaseStarted(
      `Double apply: ${turnedAway.length} borrowers, two applications each at once… `,
    );
    const pairs = await Promise.all(
      turnedAway.map((b) =>
        Promise.all(
          [0, 1].map(() =>
            b.call('borrower.apply (double)', 'POST', '/applications', {
              productId: singleProduct,
              amount: '1000',
              accountNumber: b.accountNumber,
            }),
          ),
        ),
      ),
    );
    pairs.forEach((pair, i) => {
      doubleApply.borrowers += 1;
      const funded = pair.filter((r) => r.status === 200 && r.data?.loanId);
      if (funded.length === 2) doubleApply.both += 1;
      else if (funded.length === 1) doubleApply.one += 1;
      else doubleApply.none += 1;
      for (const r of funded) addLoan(turnedAway[i], r.data.loanId, mainProvider, singleProduct);
    });
    console.log(
      `${doubleApply.one} got one loan, ${doubleApply.both} got two, ${doubleApply.none} none — ${took(t0)}.`,
    );
  }

  // ── Phase: repayment storm ───────────────────────────────────────────────
  metrics.begin('repayment storm');
  const payers = borrowers.filter((b) => b.activeLoan);
  t0 = phaseStarted(
    `Repayment storm: ${payers.length} borrowers × ${settings.repayments} wallet payments, each confirmation sent ${settings.copies}× at once… `,
  );
  const faults = { paid: 0, failed: 0, mismatch: 0, abandon: 0, notStarted: 0 };
  await inBatches(payers, payers.length, async (b) => {
    const loan = b.activeLoan;
    for (let k = 0; k < settings.repayments; k += 1) {
      const roll = Math.random();
      const fault =
        k === settings.repayments - 1 && roll < 0.05
          ? 'abandon'
          : roll < 0.1
            ? 'failed'
            : roll < 0.15
              ? 'mismatch'
              : undefined;
      const result = await pay(b, loan, '50', fault);
      if (result.started.status !== 200) {
        faults.notStarted += 1;
        return;
      }
      faults[fault ?? 'paid'] += 1;
      if (fault === 'abandon') return;
    }
  });
  // Every third borrower pays the loan off.
  const payingOff = payers.filter((b, i) => i % 3 === 0 && b.blockedUntil < Date.now());
  let paidOff = 0;
  await inBatches(payingOff, payingOff.length, async (b) => {
    const loan = b.activeLoan;
    const view = await b.call('borrower.loan', 'GET', `/loans/${loan.id}`);
    const total = view.data?.loan?.outstanding?.total;
    if (!total) return;
    const result = await pay(b, loan, (total / 100).toFixed(2));
    if (result.started.status !== 200) {
      faults.notStarted += 1;
      return;
    }
    faults.paid += 1;
    const after = await b.call('borrower.loan', 'GET', `/loans/${loan.id}`);
    loan.status = after.data?.loan?.status ?? loan.status;
    if (loan.status === 'PAID_OFF') paidOff += 1;
  });
  console.log(
    `${faults.paid} paid, ${faults.failed} failed, ${faults.mismatch} wrong amount, ${faults.abandon} abandoned; ${paidOff} loans paid off — ${took(t0)}.`,
  );

  // ── Phase: double tap ────────────────────────────────────────────────────
  metrics.begin('double tap');
  const tappers = borrowers
    .filter((b) => b.activeLoan && b.blockedUntil < Date.now() && recentStarts(b) <= 7)
    .slice(0, Math.max(5, Math.min(40, Math.floor(settings.borrowers / 4))));
  const doubleTap = { borrowers: tappers.length, both: 0, one: 0, none: 0 };
  t0 = phaseStarted(`Double tap: ${tappers.length} borrowers start two wallet payments at once… `);
  await inBatches(tappers, tappers.length, async (b) => {
    const loan = b.activeLoan;
    const pair = await Promise.all([
      startPayment(b, loan, '20', 'borrower.repay (double tap)'),
      startPayment(b, loan, '20', 'borrower.repay (double tap)'),
    ]);
    const opened = pair.filter((r) => r.status === 200);
    if (opened.length === 2) doubleTap.both += 1;
    else if (opened.length === 1) doubleTap.one += 1;
    else doubleTap.none += 1;
    // The borrower enters the PIN for whatever opened.
    for (const r of opened) await settle(b, loan, r.data.transactionId);
  });
  console.log(`${doubleTap.one} opened one payment, ${doubleTap.both} opened two — ${took(t0)}.`);

  // ── Phase: ramp ──────────────────────────────────────────────────────────
  let manualCount = 0;
  const STAFF_READS = [
    ['staff.dashboard', () => '/api/v1/lending/dashboard'],
    ['staff.portfolio', () => '/api/v1/lending/reports/portfolio'],
    ['staff.report-overview', () => '/api/v1/lending/reports/overview'],
    ['staff.repayments', () => '/api/v1/lending/repayments?pageSize=50'],
    ['staff.approvals', () => '/api/v1/approvals'],
    ['staff.funds', () => `/api/v1/lending/accounting/overview?providerId=${pick(providers)}`],
    ['staff.borrowers', () => '/api/v1/lending/borrowers?pageSize=25'],
  ];
  const activeLoans = () => loans.filter((l) => l.status === 'ACTIVE');
  const journeys = {
    async browse() {
      const b = pick(borrowers);
      await b.connect();
      await b.call('borrower.home', 'GET', '/home');
      await b.call('borrower.loans', 'GET', '/loans');
      if (b.loans.length) await b.call('borrower.loan', 'GET', `/loans/${pick(b.loans).id}`);
    },
    async repay() {
      const now = Date.now();
      const candidates = borrowers.filter(
        (b) => b.activeLoan && !b.busy && b.blockedUntil < now && recentStarts(b) <= 7,
      );
      if (!candidates.length) return journeys.browse();
      const b = pick(candidates);
      b.busy = true;
      try {
        await b.connect();
        const loan = b.activeLoan;
        await b.call('borrower.loan', 'GET', `/loans/${loan.id}`);
        const result = await pay(b, loan, '25');
        if (result.started.status !== 200) throw new Error(`repay ${result.started.status}`);
      } finally {
        b.busy = false;
      }
    },
    async apply() {
      const b = newBorrower();
      await onboard(b);
      if (!b.accountNumber) throw new Error('no account');
      const eligibility = await b.call(
        'borrower.eligibility',
        'GET',
        `/products/${rampProduct}/eligibility`,
      );
      if (!eligibility.data?.eligible)
        throw new Error(`not eligible: ${eligibility.data?.reasonCode ?? eligibility.status}`);
      const amount = String(500 + 100 * randomInt(0, 16));
      await b.call('borrower.quote', 'POST', `/products/${rampProduct}/quote`, { amount });
      const applied = await b.call('borrower.apply', 'POST', '/applications', {
        productId: rampProduct,
        amount,
        accountNumber: b.accountNumber,
      });
      if (applied.data?.status !== 'DISBURSED')
        throw new Error(
          `apply ${applied.status} ${applied.data?.status ?? applied.error?.message}`,
        );
      addLoan(b, applied.data.loanId, mainProvider, rampProduct);
      borrowers.push(b);
      await b.call('borrower.loan', 'GET', `/loans/${applied.data.loanId}`);
    },
    async staff() {
      const ip = staffIp();
      await admin.get('staff.loans', '/api/v1/lending/loans?pageSize=25', { ip });
      if (loans.length)
        await admin.get('staff.loan', `/api/v1/lending/loans/${pick(loans).id}`, { ip });
      const [label, route] = pick(STAFF_READS);
      await admin.get(label, route(), { ip });
    },
    async staffRepay() {
      const loan = pick(activeLoans());
      if (!loan) return journeys.staff();
      const ip = staffIp();
      const reference = `MAN${runTag}${(manualCount += 1)}`;
      const asked = await admin.post(
        'staff.repayment',
        `/api/v1/lending/loans/${loan.id}/repayments`,
        { amount: '10', reference, source: 'CASH', paidOn: today() },
        { ip },
      );
      if (asked.status !== 202) throw new Error(`manual repayment ${asked.status}`);
      const decided = await approver.post(
        'staff.approve',
        `/api/v1/approvals/${asked.data.approvalId}/approve`,
        { comment: 'Stress test' },
        { ip },
      );
      if (decided.data?.status === 'APPROVED') manual.set(reference.toUpperCase(), loan.id);
    },
  };
  const MIX = [
    ['browse', 30],
    ['repay', 20],
    ['apply', 15],
    ['staff', 30],
    ['staffRepay', 5],
  ];
  const mixTotal = MIX.reduce((s, [, w]) => s + w, 0);
  const pickJourney = () => {
    let roll = randomInt(0, mixTotal);
    for (const [kind, weight] of MIX) if ((roll -= weight) < 0) return kind;
    return 'browse';
  };

  const ramp = [];
  let knee = null;
  for (const rate of settings.ramp) {
    const name = `ramp ${rate}/s`;
    metrics.begin(name);
    t0 = phaseStarted(`Ramp: ${rate} journeys/s for ${settings.stepSeconds} s… `);
    const step = { rate, started: 0, completed: 0, failed: 0, dropped: 0, failures: new Map() };
    const inFlight = new Set();
    const end = performance.now() + settings.stepSeconds * 1000;
    let due = performance.now();
    while (performance.now() < end) {
      if (inFlight.size >= 500) step.dropped += 1;
      else {
        const kind = pickJourney();
        step.started += 1;
        const run = journeys[kind]()
          .then(() => (step.completed += 1))
          .catch((error) => {
            step.failed += 1;
            const key = `${kind}: ${String(error?.message ?? error).slice(0, 100)}`;
            step.failures.set(key, (step.failures.get(key) ?? 0) + 1);
          })
          .finally(() => inFlight.delete(run));
        inFlight.add(run);
      }
      due += 1000 / rate;
      const wait = due - performance.now();
      if (wait > 0) await sleep(wait);
    }
    await Promise.race([Promise.allSettled([...inFlight]), sleep(60_000)]);
    metrics.end();
    const s = metrics.summary([name]);
    const errorRate = s.count ? (s.errors / s.count) * 100 : 0;
    const result = {
      rate,
      journeysStarted: step.started,
      journeysCompleted: step.completed,
      journeysFailed: step.failed,
      dropped: step.dropped,
      achieved: step.completed / settings.stepSeconds,
      requests: s.count,
      rps: s.rps,
      p50: s.p50,
      p95: s.p95,
      p99: s.p99,
      errorRate,
      refusals: s.refusals,
      failures: [...step.failures].sort((a, b) => b[1] - a[1]).slice(0, 5),
    };
    ramp.push(result);
    const over = [];
    if (s.p95 > settings.maxP95) {
      over.push(`p95 ${duration(s.p95)} > ${duration(settings.maxP95)}`);
    }
    if (errorRate > settings.maxErrors)
      over.push(`errors ${errorRate.toFixed(1)}% > ${settings.maxErrors}%`);
    if (step.dropped > 0) over.push(`${step.dropped} journeys could not start (500 in flight)`);
    console.log(
      `${int(s.count)} requests, p95 ${duration(s.p95)}, ${errorRate.toFixed(1)}% errors — ${took(t0)}.`,
    );
    if (over.length) {
      knee = { rate, reasons: over };
      console.log(`  Stopping the ramp: ${over.join('; ')}.`);
      break;
    }
  }

  // ── Wind down: the backend finishes what is still queued before anything is checked ──
  for (const t of timers) clearInterval(t);
  metrics.begin('wind-down');
  while (ticking) await sleep(100);
  const windDown = performance.now();
  for (let calm = 0; calm < 3 && performance.now() - windDown < 180_000;) {
    const probe = await api.call(null, 'GET', '/health/ready');
    calm = probe.status === 200 && probe.ms < 250 ? calm + 1 : 0;
    await sleep(1_000);
  }
  const drainedMs = performance.now() - windDown;
  await tick();
  metrics.end();
  const after = await serverCounters(sqlDb);
  const sqlServer = counterDelta(before, after);
  const statements = await topStatements(sqlDb);

  // ── Checks ───────────────────────────────────────────────────────────────
  process.stdout.write('▸ Checks: books, audit chain, payments, capital… ');
  t0 = performance.now();

  for (const providerId of providers) {
    const verification = await admin.get(
      null,
      `/api/v1/lending/accounting/verification?providerId=${providerId}`,
    );
    const list = Array.isArray(verification.data) ? verification.data : null;
    const failed = list?.filter((c) => !c.ok) ?? [];
    const which = providerId === stormProvider ? 'capital-storm lender' : 'main lender';
    if (!list)
      check(
        'FAIL',
        `Books of the ${which} could not be verified`,
        `${verification.status} ${JSON.stringify(verification.error)}`,
      );
    else if (failed.length)
      check(
        'FAIL',
        `Books of the ${which} balance`,
        failed
          .map((c) => `${c.check}: expected ${money(c.expected)}, found ${money(c.actual)}`)
          .join('; '),
      );
    else check('PASS', `Books of the ${which} balance`, `${list.length} checks`);
  }
  for (const providerId of providers) {
    const funds =
      (await admin.get(null, `/api/v1/lending/accounting/overview?providerId=${providerId}`)).data
        ?.funds ?? {};
    const which = providerId === stormProvider ? 'capital-storm lender' : 'main lender';
    const bad = Number(funds.cash ?? 0) < 0 || Number(funds.reserved ?? 0) !== 0;
    check(
      bad ? 'FAIL' : 'PASS',
      `Funds of the ${which}: cash not negative, nothing left reserved`,
      `cash ${money(Number(funds.cash ?? 0))}, reserved ${money(Number(funds.reserved ?? 0))}`,
    );
  }

  // The CLI checks read every journal and audit record: with the backend
  // stopped, nothing competes with them.
  const survived = backend.running;
  await backend.stop();
  /** The first line that says what went wrong, when a command did not finish. */
  const reason = (result) =>
    result.output
      .split('\n')
      .map((l) => l.replace(/^✖\s*/, '').trim())
      .find((l) => l && !/^Invalid `/.test(l)) ?? `exit ${result.status}`;
  const ledger = cli(env, ['lending:ledger-verify']);
  if (ledger.status === 0) {
    check(
      'PASS',
      'The whole book reconciles (lending:ledger-verify)',
      `${ledger.json?.passed}/${ledger.json?.total} checks`,
    );
  } else if (ledger.status === 2 && ledger.json) {
    check(
      'FAIL',
      'The whole book reconciles (lending:ledger-verify)',
      `${ledger.json.total - ledger.json.passed} of ${ledger.json.total} checks failed`,
    );
  } else {
    check('FAIL', 'The whole book could not be verified (lending:ledger-verify)', reason(ledger));
  }
  const audit = cli(env, ['audit:verify']);
  if (audit.status === 0) {
    check(
      'PASS',
      'The audit trail is intact (audit:verify)',
      `${int(audit.json?.checked ?? 0)} records, status ${audit.json?.status}`,
    );
  } else if (audit.status === 2) {
    check(
      'FAIL',
      'The audit trail is intact (audit:verify): the chain is BROKEN',
      audit.json?.break ? JSON.stringify(audit.json.break) : reason(audit),
    );
  } else {
    check('FAIL', 'The audit trail could not be verified (audit:verify)', reason(audit));
  }

  // The capital was never over-committed, and nobody was refused while there was money.
  const committed = outcome.funded * LOAN;
  const available = Number(
    stormFunds.available ?? (stormFunds.cash ?? 0) - (stormFunds.reserved ?? 0),
  );
  if (committed > stormCapital || Number(stormFunds.cash ?? 0) < 0) {
    check(
      'FAIL',
      'The capital was never over-committed',
      `${outcome.funded} loans × ${money(LOAN)} = ${money(committed)} from capital of ${money(stormCapital)}`,
    );
  } else {
    check(
      'PASS',
      'The capital was never over-committed',
      `${outcome.funded} loans × ${money(LOAN)} = ${money(committed)} of ${money(stormCapital)}`,
    );
  }
  if (outcome.noFunds > 0 && available >= LOAN) {
    check(
      'FAIL',
      'Nobody was refused for funds while funds were there',
      `${outcome.noFunds} refused, yet ${money(available)} was still available`,
    );
  } else if (outcome.noFunds > 0) {
    check(
      'PASS',
      'Nobody was refused for funds while funds were there',
      `${outcome.noFunds} refused with ${money(available)} left`,
    );
  }
  if (outcome.busy > 0) {
    check(
      'WARN',
      'Applications turned away as busy in the capital storm',
      `${outcome.busy} of ${ready.length} got 503 (a lock not granted in time)`,
      'load',
    );
  }
  if (outcome.other > 0) {
    check(
      'WARN',
      'Applications refused for another reason in the capital storm',
      [...outcome.otherMessages].map(([m, n]) => `${n}× ${m}`).join('; '),
      'load',
    );
  }

  const allLoans = await loansOf(sqlDb, providers);
  const perBorrower = new Map();
  for (const l of allLoans.filter((l) => l.productId === singleProduct))
    perBorrower.set(l.borrowerId, (perBorrower.get(l.borrowerId) ?? 0) + 1);
  const twoLoans = [...perBorrower.values()].filter((n) => n > 1).length;
  if (doubleApply.borrowers) {
    check(
      twoLoans ? 'FAIL' : 'PASS',
      'One loan at a time: two applications at once give one loan',
      `${doubleApply.borrowers} borrowers applied twice at once: ${twoLoans} have two loans`,
    );
  }

  check(
    doubleTap.both ? 'FAIL' : 'PASS',
    'One open wallet payment per loan: a double tap opens one payment',
    `${doubleTap.both} of ${doubleTap.borrowers} double taps opened two payments`,
  );

  // Every wallet payment booked exactly once, or not at all.
  const booked = await walletPayments(sqlDb, providers);
  const problems = { lost: [], twice: [], wrong: [], phantom: [], unknown: 0 };
  let credited = 0;
  /** Paid in the wallet, but every confirmation was turned away (429, 5xx, no answer). */
  const undelivered = [];
  for (const [transactionId, want] of expected) {
    const row = booked.get(transactionId);
    if (!row) {
      problems.unknown += 1;
      continue;
    }
    if (row.booked > 1) problems.twice.push(transactionId);
    if (want.kind === 'paid') {
      const done = row.status === 'COMPLETED';
      if (done && row.booked === 0 && row.heldAsCredit) credited += 1;
      else if (done && row.booked === 0)
        problems.lost.push(`${transactionId} (completed, nothing booked)`);
      else if (done && row.bookedAmount !== row.amount * row.booked)
        problems.wrong.push(transactionId);
      // The gateway would try again later, or staff settle it from Not booked.
      else if (!done && !want.accepted) undelivered.push(`${transactionId} (${row.status})`);
      else if (!done) problems.lost.push(`${transactionId} (accepted, still ${row.status})`);
    } else if (row.booked > 0) {
      problems.phantom.push(`${transactionId} (${want.kind}, ${row.status})`);
    }
  }
  for (const [transactionId, row] of booked)
    if (!expected.has(transactionId) && row.booked > 1) problems.twice.push(transactionId);
  const paidCount = [...expected.values()].filter((w) => w.kind === 'paid').length;
  const walletDetail = `${int(expected.size)} payments (${int(paidCount)} paid), confirmations sent ${settings.copies}× at once`;
  if (
    problems.lost.length +
      problems.twice.length +
      problems.wrong.length +
      problems.phantom.length +
      problems.unknown ===
    0
  ) {
    check(
      'PASS',
      'Every wallet payment booked exactly once, and nothing else',
      `${walletDetail}${credited ? `; ${credited} held as credit` : ''}`,
    );
  } else {
    const parts = [];
    if (problems.twice.length) parts.push(`booked twice: ${problems.twice.slice(0, 5).join(', ')}`);
    if (problems.lost.length)
      parts.push(`accepted but not booked: ${problems.lost.slice(0, 5).join(', ')}`);
    if (problems.wrong.length) parts.push(`wrong amount: ${problems.wrong.slice(0, 5).join(', ')}`);
    if (problems.phantom.length)
      parts.push(`booked though failed or abandoned: ${problems.phantom.slice(0, 5).join(', ')}`);
    if (problems.unknown) parts.push(`${problems.unknown} not found`);
    check(
      'FAIL',
      'Every wallet payment booked exactly once, and nothing else',
      `${walletDetail}. ${parts.join('; ')}`,
    );
  }
  if (undelivered.length) {
    check(
      'FAIL',
      'Every wallet payment was confirmed to the backend in time',
      `${undelivered.length} paid in the wallet but every confirmation was turned away (429, 5xx, no answer) ` +
        `for about 30 s: not booked until the gateway tries again or staff settle it from Not booked`,
      'load',
    );
  }

  const manualBooked = await manualRepayments(sqlDb, providers);
  const manualWrong = [...manual.keys()].filter((ref) => manualBooked.get(ref) !== 1);
  if (manual.size) {
    check(
      manualWrong.length ? 'FAIL' : 'PASS',
      'Every approved staff repayment booked exactly once',
      `${manual.size} approved${manualWrong.length ? `; wrong: ${manualWrong.slice(0, 5).join(', ')}` : ''}`,
    );
  }

  const overall = metrics.summary();
  const errorOps = overall.byOp.filter((o) => o.errors > 0);
  const errorCount = errorOps.reduce((s, o) => s + o.errors, 0);
  const only503 = errorOps.every((o) =>
    Object.keys(o.statuses).every((s) => !isError(Number(s)) || s === '503'),
  );
  check(
    errorCount === 0 ? 'PASS' : only503 ? 'WARN' : 'FAIL',
    'Nobody (borrower, staff, gateway) got a server error or no answer',
    errorCount === 0
      ? `${int(overall.count)} requests`
      : `${int(errorCount)} of ${int(overall.count)} requests: ${errorOps.map((o) => `${o.label} ${statusText(Object.fromEntries(Object.entries(o.statuses).filter(([s]) => isError(Number(s)))))}`).join('; ')}`,
    'load',
  );
  // Through the real stack the BFF stops waiting and answers 504, while the backend carries on.
  const bffTimeout = bffTimeoutMs();
  const overBff = metrics.slowerThan(bffTimeout);
  const overBffCount = overBff.reduce((s, [, n]) => s + n, 0);
  check(
    overBffCount ? 'FAIL' : 'PASS',
    `Every answer came within the BFF's ${bffTimeout / 1000} s timeout (after it, the user gets 504 while the backend carries on)`,
    overBffCount
      ? `${int(overBffCount)} did not: ${overBff
          .slice(0, 6)
          .map(([label, n]) => `${label} ×${n}`)
          .join('; ')}`
      : '',
    'load',
  );
  const limited = overall.byOp.filter((o) => o.statuses[429]);
  if (limited.length)
    check(
      'WARN',
      'Rate limits answered 429',
      limited.map((o) => `${o.label} ×${o.statuses[429]}`).join('; '),
      'load',
    );
  if (backend.stats.auditKeptOnDisk > 0) {
    check(
      'WARN',
      'Audit records the database did not take in time',
      `${backend.stats.auditKeptOnDisk} kept on disk and written to the trail later (AUDIT_FALLBACK_DIR)`,
      'load',
    );
  }
  const loggedErrors = [...backend.stats.errorMessages]
    .filter(([m]) => !/^Audit record kept on disk/.test(m))
    .sort((a, b) => b[1] - a[1]);
  if (loggedErrors.length) {
    check(
      'WARN',
      'The backend logged errors',
      loggedErrors
        .slice(0, 5)
        .map(([m, n]) => `${n}× ${m}`)
        .join('; '),
      'load',
    );
  }
  const credits = allLoans.filter((l) => l.credit > 0);
  if (credits.length) {
    check(
      'INFO',
      'Loans left with a credit (paid beyond the balance)',
      `${credits.length}, ${money(credits.reduce((s, l) => s + l.credit, 0))} in all`,
    );
  }
  if (!survived)
    check(
      'FAIL',
      'The backend kept running',
      'it exited during the run; see the backend log',
      'load',
    );
  console.log(`done in ${took(t0)}.`);

  // ── Report ───────────────────────────────────────────────────────────────
  const phaseNames = [...metrics.phases.keys()].filter((n) => n !== 'setup' && n !== 'wind-down');
  const healthOf = (name) => {
    const h = health.get(name);
    if (!h?.durations.length) return { p95: 0, failures: 0 };
    const sorted = [...h.durations].sort((a, b) => a - b);
    return { p95: sorted[Math.ceil(0.95 * sorted.length) - 1], failures: h.failures };
  };
  const phaseRows = phaseNames.map((name) => ({
    name,
    ...metrics.summary([name]),
    health: healthOf(name),
  }));
  console.log('\nPhases');
  console.log(
    table(
      [
        { header: 'phase', value: (r) => r.name, align: 'left' },
        { header: 'seconds', value: (r) => r.seconds.toFixed(1) },
        { header: 'requests', value: (r) => int(r.count) },
        { header: 'per s', value: (r) => r.rps.toFixed(1) },
        { header: 'p50', value: (r) => ms(r.p50) },
        { header: 'p95', value: (r) => ms(r.p95) },
        { header: 'p99', value: (r) => ms(r.p99) },
        { header: 'max', value: (r) => ms(r.max) },
        { header: 'refused', value: (r) => int(r.refusals) },
        { header: 'errors', value: (r) => int(r.errors) },
        {
          header: 'health p95',
          value: (r) =>
            r.health.failures
              ? `${ms(r.health.p95)} (${r.health.failures} down)`
              : ms(r.health.p95),
        },
      ],
      phaseRows,
    ),
  );
  for (const name of ['onboarding', 'capital storm', 'repayment storm']) {
    const s = metrics.summary([name]);
    if (!s.count) continue;
    console.log(`\n${name[0].toUpperCase()}${name.slice(1)} — by operation (slowest p95 first)`);
    console.log(opTable(s.byOp));
  }
  const rampNames = phaseNames.filter((n) => n.startsWith('ramp '));
  if (rampNames.length) {
    console.log('\nRamp');
    console.log(
      table(
        [
          { header: 'journeys/s', value: (r) => String(r.rate) },
          { header: 'achieved', value: (r) => r.achieved.toFixed(1) },
          { header: 'failed', value: (r) => int(r.journeysFailed) },
          { header: 'requests/s', value: (r) => r.rps.toFixed(1) },
          { header: 'p50', value: (r) => ms(r.p50) },
          { header: 'p95', value: (r) => ms(r.p95) },
          { header: 'p99', value: (r) => ms(r.p99) },
          { header: 'errors %', value: (r) => r.errorRate.toFixed(1) },
        ],
        ramp,
      ),
    );
    const rampOps = metrics.summary(rampNames);
    console.log('\nRamp — by operation, all steps (slowest p95 first)');
    console.log(opTable(rampOps.byOp));
    const journeyFailures = new Map();
    for (const r of ramp)
      for (const [m, n] of r.failures) journeyFailures.set(m, (journeyFailures.get(m) ?? 0) + n);
    if (journeyFailures.size) {
      console.log('\nJourneys that did not finish');
      for (const [m, n] of [...journeyFailures].sort((a, b) => b[1] - a[1]).slice(0, 8))
        console.log(`  ${String(n).padStart(5)}× ${m}`);
    }
    console.log(
      knee
        ? `\nThe ramp stopped at ${knee.rate} journeys/s: ${knee.reasons.join('; ')}.`
        : `\nThe ramp reached ${settings.ramp.at(-1)} journeys/s within p95 ${settings.maxP95} ms and ${settings.maxErrors}% errors.`,
    );
  }
  const samples = overall.byOp
    .flatMap((o) => o.samples.map(([text, n]) => ({ label: o.label, text, n })))
    .sort((a, b) => b.n - a.n);
  if (samples.length) {
    console.log('\nRefusals and errors (most frequent)');
    for (const s of samples.slice(0, 12))
      console.log(`  ${String(s.n).padStart(5)}× ${s.label}: ${s.text}`);
  }
  if (sqlServer) {
    console.log('\nSQL Server during the run (the whole server)');
    console.log(
      `  deadlocks ${int(sqlServer.deadlocks)}, lock waits ${int(sqlServer.lockWaits)} (${int(sqlServer.lockWaitMs)} ms), lock time-outs ${int(sqlServer.lockTimeouts)}; ` +
        `the backend started ${int(backend.stats.deadlockRetries)} transactions over as deadlock victims`,
    );
    if (sqlServer.waits.length)
      console.log(
        `  waits: ${sqlServer.waits
          .slice(0, 6)
          .map((w) => `${w.type} ${int(w.ms)} ms`)
          .join(', ')}`,
      );
  }
  if (statements?.length) {
    console.log(
      `\nWhere ${db.database} spent its time (statements, elapsed time includes waiting)`,
    );
    console.log(
      table(
        [
          { header: 'total', value: (r) => duration(r.elapsedMs) },
          { header: 'runs', value: (r) => int(r.executions) },
          { header: 'avg', value: (r) => duration(r.elapsedMs / Math.max(1, r.executions)) },
          { header: 'max', value: (r) => duration(r.maxMs) },
          { header: 'cpu', value: (r) => duration(r.cpuMs) },
          { header: 'statement', value: (r) => r.statement.slice(0, 110), align: 'left' },
        ],
        statements,
      ),
    );
  }
  console.log(
    `\nBackend: ${int(backend.stats.slowRequests)} requests it logged as slow, ${int(backend.stats.errors)} errors and ${int(backend.stats.warnings)} warnings in its log; ` +
      `${int(gateway.sms)} SMS and ${int(gateway.initiations.size)} wallet payments reached the stand-in.`,
  );

  const order = { FAIL: 0, WARN: 1, PASS: 2, INFO: 3 };
  for (const [group, heading] of [
    ['money', 'Checks — money and records (must hold under any load)'],
    ['load', `Checks — under this load (${pool} database connections, this machine)`],
  ]) {
    const list = checks
      .filter((c) => c.group === group)
      .sort((a, b) => order[a.level] - order[b.level]);
    if (!list.length) continue;
    console.log(`\n${heading}`);
    for (const c of list)
      console.log(`  ${c.level.padEnd(4)}  ${c.title}${c.detail ? ` — ${c.detail}` : ''}`);
  }
  const failed = checks.filter((c) => c.level === 'FAIL').length;

  const report = {
    startedAt: stamp,
    settings: { ...settings, pool, maintenanceSeconds },
    environment: {
      database: db.database,
      server: db.server,
      sqlServer: server,
      node: process.version,
      backendReadyMs: backend.readyMs,
      bffTimeoutMs: bffTimeout,
    },
    phases: Object.fromEntries(
      phaseRows.map(({ name, byOp, ...rest }) => [
        name,
        { ...rest, byOp: byOp.map(({ samples: s, ...o }) => ({ ...o, samples: s })) },
      ]),
    ),
    ramp: ramp.map((r) => ({ ...r, failures: r.failures })),
    knee,
    capitalStorm: {
      applicants: ready.length,
      capital: stormCapital,
      loan: LOAN,
      ...outcome,
      otherMessages: [...outcome.otherMessages],
      fundsAfter: stormFunds,
    },
    doubleApply,
    doubleTap,
    repaymentStorm: { ...faults, paidOff },
    walletPayments: {
      expected: expected.size,
      paid: paidCount,
      heldAsCredit: credited,
      undelivered,
      problems,
    },
    manualRepayments: manual.size,
    drainedMs,
    sqlServer,
    topStatements: statements,
    backendLog: {
      errors: backend.stats.errors,
      warnings: backend.stats.warnings,
      deadlockRetries: backend.stats.deadlockRetries,
      auditKeptOnDisk: backend.stats.auditKeptOnDisk,
      slowRequests: backend.stats.slowRequests,
      topErrors: [...backend.stats.errorMessages].sort((a, b) => b[1] - a[1]).slice(0, 10),
      topWarnings: [...backend.stats.warningMessages].sort((a, b) => b[1] - a[1]).slice(0, 10),
    },
    gateway: {
      tokenValidations: gateway.validations,
      initiations: gateway.initiations.size,
      sms: gateway.sms,
    },
    checks,
    files,
  };
  await cleanup();
  writeFileSync(files.report, JSON.stringify(report, null, 2));
  console.log(`\nReport: ${path.relative(process.cwd(), files.report)}`);
  console.log(`Backend log: ${path.relative(process.cwd(), files.backendLog)}`);
  console.log(failed ? `\n${failed} check(s) failed.` : '\nEvery check passed.');
  return failed ? 1 : 0;
}
