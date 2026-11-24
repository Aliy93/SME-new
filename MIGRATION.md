# SME Lending on AppCore: migration notes

`SME-new` is the SME Lending product (`../SME-L`) rebuilt on the AppCore
framework (`proj/appcore`). SME-L is unchanged (its git tree is clean).

It runs on the **existing SME SQL Server database**: the lending tables keep
their names and columns, AppCore's tables are added beside them, and the data
stays where it is. The lending rules — integer money, the business-day
calendar, the loan engine, terms snapshots, scoring and loan cycles, accrual,
the payment waterfall, the double-entry ledger per provider, maker–checker on
every money and pricing change, provider-scoped staff, borrower identity across
phone numbers — are preserved. What changed is the architecture around them:
every lending feature is now built the way AppCore builds its own.

## Running it

Requirements: Node 24, SQL Server 2022 (the SME database, or an empty one).
Redis is optional in development (`KV_STORE=memory`).

```bash
# backend → http://localhost:4000  (Swagger: /docs)
cd backend
npm install
#   backend/.env: DATABASE_URL=sqlserver://HOST:1433;database=SME_L;user=…;password={…};encrypt=true;trustServerCertificate=true
#   Lending settings are at the end of .env.example.
npm run db:setup                 # creates the database if needed, adopts an SME one, applies migrations
npm run cli -- permissions:sync  # AppCore and lending permissions and roles
npm run db:seed                  # development only: demo staff (below)
npm run db:seed:lending-demo     # development only: 2 providers, 3 products, 12 loans in every state
npm run start:dev

# frontend → http://localhost:3100 (npm run dev; the Docker image uses 3000)
cd ../frontend
npm install
npm run dev
```

| Who | Sign in | Shows |
|---|---|---|
| Staff | `admin` / `Admin@12345` | Everything (super user) |
| Staff | `officer`, `credit`, `finance`, `approver` / `Passw0rd!2026` | One lending role each (Loan Officer, Credit Manager, Finance, Approver) |
| Borrower | `/connect?test=1`, any `09…` number | Needs `ALLOW_TEST_LOGIN=true` (never in production) |

## Moving an existing SME installation

On the SME database, once, in this order:

1. **Back up the database.** `node scripts/db-backup.js` writes a COPY_ONLY,
   checksummed backup on the database server (the login needs
   `db_backupoperator`).
2. `npm run db:setup` — recognises the SME tables, records the baseline
   migration as applied instead of running it, then applies AppCore's tables
   and the lending catalogue columns (version, soft delete, created/updated
   by). It never drops or rewrites lending data. SME's settings are copied to
   AppCore's settings table.
3. `npm run cli -- permissions:sync` — the permission catalogue and roles.
4. `npm run cli -- lending:migrate-staff --dry-run`, then without
   `--dry-run` — SME staff become AppCore users with the same e-mail, name,
   phone and **password** (the bcrypt hash is kept and replaced by Argon2id at
   the next sign-in), their role, and their provider scope. Everything they
   did keeps pointing at them. It reports SME change requests still waiting
   for a checker: those are **not** carried into AppCore's approval queue, so
   decide them in SME before switching, or have their makers submit them
   again.
5. `npm run cli -- lending:backfill-phones` and
   `npm run cli -- lending:migrate-documents` — only for an SME database older
   than borrower phone history and the document catalogue. Both are safe to
   run on any database (they skip what is done).
6. `npm run cli -- lending:ledger-verify` — must report every check passed.

Each step is safe to repeat.

### Before switching traffic from SME-L

- [ ] SME change requests still waiting for a checker are decided in SME-L
  (step 4 reports how many). They are not carried into AppCore's approval
  queue; anything left undecided has to be submitted again here.
- [ ] Until SME-L is retired, remember it still has the provider defect
  described below: a provider without both account numbers cannot be
  approved there.
- [ ] `lending:ledger-verify` passes on the production database.
- [ ] The backend image includes FreeSerif (it does from the Dockerfile in
  this repository), so loan statements and receipts print Amharic names.

## Operations

| Task | How |
|---|---|
| Maintenance (expire wallet payments, send queued disbursements, accrue, reminders) | Runs inside the backend every `WORKER_INTERVAL_SECONDS` on AppCore's job scheduler (one instance at a time). With `LENDING_MAINTENANCE_JOB=false`: `POST /api/cron/tick` with `x-cron-secret`, or `npm run cli -- lending:maintenance [--watch]` |
| Ledger check (alert on a non-zero exit) | `npm run cli -- lending:ledger-verify` |
| Accrue the whole book now | Accounting › Run accruals (platform finance staff), or `lending:maintenance` |
| Who works for which provider | Lending governance › Lending staff (needs `users:update`; the person's sessions end so the change applies at once) |
| Lending settings | Administration › Settings › Lending (platform, payments, notifications). Settings marked with a shield go to a checker |
| Demo data | `npm run cli -- lending:seed-demo [--reset]` (refused in production) |

Daily reminders are claimed once per business day in the same `SystemSetting`
rows SME used (`job.reminders.lastDay`), so a restart or a second instance
never sends them twice, and the switch from SME does not resend that day's.

## Architecture

### Backend (`backend/src/modules/lending`)

One NestJS module per feature, each with AppCore's four layers:

```
domain/          pure rules: no framework, no I/O, no zod, no env (lint-enforced)
application/     use cases and services; ports (interfaces) for every dependency
infrastructure/  Prisma repositories and queries, SQL Server locks and sequences,
                 core banking, payment gateway, SMS, file storage, session tokens
presentation/    controllers: Zod DTOs, permission decorators, OpenAPI
```

| Feature | Holds |
|---|---|
| `kernel/` | Shared ports and adapters: locks (`sp_getapplock`, order borrower → provider funds → loan), document numbers (SQL Server sequences), core banking (+ simulator), payment gateway, super app, SMS, borrower files, borrower session tokens, rate limits, staff scope, lending settings and audit trail |
| `ledger/` | Chart of accounts, journal posting, trial balance, verification, capital, tax remittance |
| `catalogue/` | Providers (+ terms, funds), products (+ tiers, status, loan cycle), taxes, document types, customer lists, credit scoring |
| `borrowers/` | Identity across phone numbers, verified accounts, core-banking profile, documents and their review, phone change, sign-in |
| `origination/` | Eligibility (a pure decision), provider credit, applications and review, loan creation, disbursement with the three-valued outcome and its resolution |
| `servicing/` | Loan view, accrual, repayments (wallet, manual), reversal, write-off, refund, the gateway callback |
| `notifications/` | SMS templates (en/am), delivery log |
| `borrower-app/` | The borrower API, behind its own session guard |
| `operations/` | Maintenance pass, cron tick, payment callback, manual accruals |
| `reports/` | Dashboard and the nine reports (pure figures over a query port), CSV exports |
| `staff/` | Provider scope of staff accounts |
| `adoption/` | The one-off steps for an SME database (CLI) |

Every change to money, pricing or who a borrower is goes through AppCore's
approval gate: the controller answers `202` with a ticket, the change runs
when a checker with the right permission approves it, and each handler
presents the change to the checker as labelled before/after rows (compared
with the record as it is now when it has moved since the request).
Provider-scoped staff only see their provider's requests.

### Frontend (`frontend/src/features/lending`)

| Folder | Holds |
|---|---|
| `api/` | BFF routes. `lending-route.ts` builds every route from its backend operation (`staffRoute('GET /lending/loans', 'lending.loans:read', …)`), so its type comes from the shared contract; the files under `app/api/lending` and `app/api/app` are one line each |
| `hooks/` | TanStack Query hooks per resource |
| `components/` | The console screens, on AppCore's UI kit (DataTable, forms, dialogs, StatStrip, charts) |
| `borrower/` | The borrower app (phone-width, bottom navigation) |
| `i18n/` | English and Amharic |

```
Console screen  → hook → /api/lending/…  (staff session, CSRF) → /api/v1/lending/…
Borrower screen → hook → /api/app/…      (sealed sme.borrower cookie) → /api/v1/lending/app/…
Scheduler       → POST /api/cron/tick        → /lending/cron/tick        (x-cron-secret)
Gateway         → POST /api/payment/callback → /lending/payment/callback (its own signature)
```

The borrower session token comes back from the backend inside the response
envelope (`meta.borrowerSession`, so payload encryption covers it); the BFF
seals it into an httpOnly cookie and strips it, so the browser never holds it.

### The borrower app

| Topic | How it works |
|---|---|
| What to pay next | The server works out every figure (`nextInstallment` in the loan view): `amount` is everything due by the due date (overdue principal, this installment's principal and the charges to that day, less credit), `payToday` the same paid today, `principalDueBy` and `charges` its parts. The app does no money arithmetic. Due-date reminders by SMS use the same `amount` |
| Why a borrower cannot borrow | Eligibility answers carry `reasonCode` (20 codes, an enum in the contract) and `reasonParams`; the app words them in English or Amharic (`lending.app.reasons`). `reason` stays the English sentence for staff and logs |
| Dates | Amharic readers see the Ethiopian calendar, in the app and in Amharic SMS, in one form: "21 ኅዳር 2019 ዓ.ም." (`formatDayEthiopic` in the backend, `ethiopicDate` in the app, tested with the same dates) |
| Offers | Each offer shows what ETB 1,000 (kept inside the product's limits) costs to repay, from the real quote, kept for five minutes |
| Wallet repayment | The repay response says when the payment expires (`expiresAt`, from the timeout setting). A payment still waiting for the PIN comes back on the loan (`pendingPayment`), so the page keeps waiting on it, and a second payment is refused while it is open |
| Quotes | Money in minor units, like every other response (it used to be decimal) |
| Signing out | Real sessions belong to the super app, so the app shows "Sign out" only for test sessions. A session ends after `BORROWER_IDLE_MINUTES` (30) without use, and at most `BORROWER_SESSION_HOURS` (8) after sign-in. Whether signing out of the super app should also end it is still to agree with the super app team |
| PDFs for staff | The console's loan page prints the loan statement and each repayment's receipt (document sources `lending-loans` and `lending-repayments`); Amharic names print in FreeSerif |

## Decisions

| Topic | Decision |
|---|---|
| Database | The existing SME SQL Server database, adopted in place. AppCore's PostgreSQL-specific pieces were rebuilt for SQL Server: the audit hash chain (sequence, app locks, T-SQL trigger), JSON columns as text, sequences, app locks |
| Money | Integer minor units end to end: in the API (`principal: 1000000` is 10,000.00), in the screens until they are formatted. Amounts typed by people travel as decimal text |
| Permissions | `lending.<area>:<action>`, granted on AppCore's Roles page. The lending roles hold AppCore's `approvals:approve` where they check changes |
| Pending SME change requests | Reported by `lending:migrate-staff`, not converted: SME's payloads do not map one-to-one onto the new handlers, and a checker should see the change in the form it will run in |
| Reminder claims | In SQL Server (`SystemSetting`), not the key/value store: durable across restarts without Redis |
| Lending approvals and settings screens | Retired: the console links to AppCore's Approvals and Settings, which now show presentation rows, units and approval-gated settings |
| Request body limit | `BODY_LIMIT=16mb`: uploads (documents, customer lists, data sets) travel as base64 JSON |

Framework changes made for lending, all general: principal attributes (a
feature contributes scoping attributes such as `providerId` to the token),
approval handlers with scope, mandatory flag, checker context and
presentation, sensitive and unit settings with a validator, a transaction
`afterCommit` hook, the external client's failure description
(reached/status/body), form bodies and exact base URLs on the external
client, and SQL Server throughout.

## Defect found in the original

SME's provider schema turned a blank account number into `null`, and the
checker's re-validation at approval then rejected that `null`: a provider
created or updated without both account numbers could never be approved.
Fixed here and covered by `test/lending-catalogue.e2e-spec.ts`.
**SME-L still has the defect.**

## Verification

Last run on 24 Nov 2026, after the borrower-app changes (2a47a4f) and the
fixes on `fix/audit-gaps`, except the last two rows, which date from the
migration.

| Check | Result |
|---|---|
| Backend `npm run check` (typecheck, lint with no relaxed rules, unit tests, contract drift) | Pass: 57 files, 435 tests (was 48 files, 384 tests) |
| Backend API e2e (`npm run test:e2e`, throwaway SQL Server database `*_test`) | Pass: 10 files, 108 tests (was 103) — AppCore's suites plus catalogue, staff flows, borrower app, operations and reports |
| Frontend `npm run check` (contract, typecheck, lint, format, tests, config, i18n, route access) | Pass: 66 files, 1079 tests (was 61 files, 1046); translations complete, no warnings |
| Frontend production build | Pass. Next.js 16.4.2 stops the first `build` (and every `next dev`) to show a security notice: it is affected by published advisories fixed after 16.4.4. Upgrade `next` |
| Browser-level smoke through the BFF (`node tools/migration/e2e-smoke.mjs`), backend and `next start` against a throwaway `*_test` database with `lending:seed-demo` | 76/76: every console and borrower page, maker–checker round trip with presentation rows and self-approval refused, capital, product activation, borrower sign-in, documents, apply → disbursed, repay, CSV export, CSRF refusal, access denials, sign-out, machine endpoints |
| On the existing `SME_L` database (read-only), at the migration | Migrations up to date; `lending:ledger-verify` 40/40; `lending:migrate-staff --dry-run` clean |
| Demo seed through the real services (`lending:seed-demo`), at the migration | 12 loans in every state; ledger 40/40 |

## Migration tooling

`tools/migration/`:

- `PLAN.md` — the rebuild checklist.
- `e2e-smoke.mjs` — the browser-level smoke test above; rerun it after
  changing the lending BFF or screens.
- `convert-schema.mjs`, `sqlserver-repositories.mjs`, `assert-indexed.mjs` —
  the one-off scripts that produced the SQL Server schema and adapted AppCore's
  repositories; kept as a record.
- `first-port/` — the earlier mechanical port that this rebuild replaced,
  kept only for comparison; nothing uses it.
