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
npm run db:seed                  # development only: demo staff (below); prints each password once
npm run db:seed:lending-demo     # development only: 2 providers, 3 products, 12 loans in every state
npm run start:dev

# frontend → http://localhost:3100 (npm run dev; the Docker image uses 3000)
cd ../frontend
npm install
npm run dev
```

| Who | Sign in | Shows |
|---|---|---|
| Staff | `0911000010` (admin) | Everything (super user) |
| Staff | `0911000015` to `0911000018` (officer, credit, finance, approver) | One lending role each (Loan Officer, Credit Manager, Finance, Approver) |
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

### Deploying the changes of November 2026

In this order, on an installation that already runs an earlier version:

1. Back up the database (as in step 1 above), then `npm run db:setup`: the
   migrations `20261125090000` to `20261126160000`. They add tables and
   columns and move approval scopes to their own table; no lending row is
   rewritten. The last one (the account a borrower chooses) adds two
   nullable columns.
2. `npm run cli -- permissions:sync`: campaigns are a new area
   (`lending.notifications.campaigns`), given to the roles that need it.
3. Configuration:
   - **Redis is required for borrowers** (`KV_STORE=redis`). Every borrower is
     signed out once by this release.
   - `AUDIT_FALLBACK_DIR` on a persistent volume (`docker-compose.staging.yml`
     already keeps `/app/storage`).
   - Add `users.update` to `APPROVAL_ACTIONS` where the file sets its own list.
   - `SMS_API_URL` (`SMS_API_KEY`): without it campaigns wait, and SMS as a
     second sign-in factor is refused.
   - Optional: `PASSWORD_BREACH_CHECK=true` once information security agrees
     to the outside call (`PASSWORD_BREACH_URL` may point at an internal mirror).
4. **Change the password of every account that still has one that was printed
   in the repository** (seed and demo accounts of earlier versions). The seed no
   longer contains any.
5. Payments: a wallet payment waits as long as the stored timeout setting says
   (Settings › Lending › Payments). A value saved before stays (30 minutes on
   older installations); 2 fits the super app's PIN screen.
6. Branches: bring the `branches` list (Administration › Reference data) in
   line with core banking's branch codes, each under its district. A code may
   be written 222 or 0222. Where core banking names a branch by its number
   (132) and the list has the full code (ET0010132), borrowers get the list's
   code; those who already have the number, within one maintenance pass.
   Borrowers get their branch at their next sign-in,
   and 500 a day from the maintenance pass.
7. The Approver role, on an installation that already has it
   (`permissions:sync` reports the difference and changes no existing role):
   under Roles, a Super Admin gives it *Borrowers: approve* (a change of phone
   number needs a checker other than a second Super Admin) and takes
   *Settings: approve* away (it decided nothing: a sensitive setting is checked
   by who may manage settings). Where the standard roles were never edited,
   `npm run cli -- permissions:sync --reset-roles` does it.
8. `npm run cli -- lending:ledger-verify`.

### Branch managers in lending, administrators and roles (10 December 2026)

**The Branch Manager role does the work of a loan officer** next to managing
the users of the branch: it reads the dashboard, borrowers, loans and reports,
decides applications and documents, and records repayments for approval.

**An Administrator changes the roles of any account but a Super Admin's**
(`users:assign-roles`), also to roles that grant what they do not hold
themselves. Never to Super Admin, never their own, and only the roles: such an
account's e-mail address, phone, branch and password stay a Super Admin's
matter. The change waits for a second person (`users.update` in
`APPROVAL_ACTIONS`; keep it there), who may not be the one who gets the roles.
Creating an account needs no approval, so an administrator makes it a User
first and changes the role after.

1. Before the update: under Lending staff, give every Branch Manager their
   branch. One who shows *Every branch* sees every borrower of the bank from
   then on.
2. `npm run db:setup`: the migration `20261210120000` gives both roles the
   permissions on an installation that has them (Branch Manager only while it
   has no lending permission at all). It changes no other role.
3. `npm run cli -- permissions:sync`.

### Applying while documents are checked (30 November 2026)

Borrowers may apply once every document a product asks for is *sent*: while
any is still being reviewed, the application waits (`AWAITING_DOCUMENTS`) and
moves on by itself when the last one is approved — paid out at once for an
instant product, to a loan officer for a reviewed one — but only on the terms
the borrower agreed to. If they no longer qualify, their limit fell below the
amount, the account can no longer be paid, the lender's terms or the price
changed, or the documents are not approved within the set days, it closes
(`LAPSED`) with the reason and the borrower is told by SMS. One application at
a time waits for documents with each lender, and it counts against the
borrower's open loans.

1. Back up the database, then `npm run db:setup`: the migration
   `20261130100000_apply_before_documents` adds two nullable columns
   (`LoanApplication.agreedTerms`, `DocumentType.askAboveAmount`). No row is
   changed.
2. Settings › Lending: *Target time to review a borrower document* (4 hours by
   default; documents waiting longer are flagged in the queue and on the
   dashboard, and borrowers are told to expect an answer within it) and *How
   long an application waits for its documents* (7 days).
3. Notifications › Templates: three new messages (*Application waiting for
   documents*, *Documents approved, application with a loan officer*,
   *Application closed while waiting for documents*). *Documents approved* now
   goes once for the documents approved together; an edited wording of it
   stays as it was.
4. Document types: a document can be asked only by products lending more than
   an amount (*Ask only for products lending more than*), so a small starter
   product asks for less. Empty, as every existing type is, it is asked as
   before.

### Phone sign-in, scoring columns and unconfirmed payouts (1 December 2026)

Three changes, taken from gebeya-new (the first two) and the Loan pilot (the
third).

**Staff sign in with their mobile number.** The sign-in form asks for the
phone number (any way of writing it: `0911223344`, `911223344`,
`+251 911 22 33 44`); Ethio Telecom 09… and Safaricom 07… numbers are
accepted and kept as `0911223344`, which is the account's username. The Users
page asks for the number instead of a username; changing it changes how the
person signs in and signs them out. People no longer edit their own number in
their profile: an administrator does (it is where SMS codes go). Forgot
password takes the phone number or the e-mail address.

1. Back up the database, then `npm run db:setup`: the migration
   `20261201100000_staff_sign_in_with_phone` changes data only. Every account
   in use with an Ethiopian mobile number now signs in with it. An account is
   left signing in with its old username when it has no mobile number, shares
   its number with another account in use, or signs in through single sign-on.
2. Before telling staff, list who still signs in with a username
   (`npm run cli -- users:list`, the SIGN-IN column) and give each a number:
   Users › Edit, or `npm run cli -- users:phone <username> <phone>` (for an
   administrator without one, for example). Until then their old username
   keeps working, so nobody is locked out by the upgrade.
3. The first administrator of a new environment:
   `npm run cli -- users:create --phone 0911223344 --email … --full-name … --role SUPER_ADMIN`.
4. Development seed: the demo accounts sign in with `0911000010` (admin),
   `0911000011` (useradmin), `0911000012` (manager), `0911000013` (auditor),
   `0911000001` (jdoe), `0911000014` (mfa.demo), `0911000015` (officer),
   `0911000016` (credit), `0911000017` (finance), `0911000018` (approver);
   `prisma/demo-accounts.ts` lists them.

**Credit scoring: the columns of a data set are configured as in gebeya-new.**
A data set can start from a sample file (names from its header row, types
guessed from the first rows, the phone column found), and is edited or deleted
afterwards. A text column may list the values it holds: an upload is checked
against them (a row with another value is rejected with the reason, a value
typed in another case is kept as listed), and a scoring rule on it picks its
value from that list. The rule editor offers only the conditions a field
takes and enters a range as two numbers.

- No migration: the columns are kept as before, a list of values is optional.
- An edit is refused while the approved scoring model reads a column it would
  remove, rename or retype, or a value it would drop from a list: the model is
  changed first (and a second person approves that). Rows already uploaded
  keep their values under the names they had until the next upload.
- Deleting a data set deletes its rows and upload history; it is refused while
  the model reads its columns. It needs *Credit Scoring › Delete*, which only
  Super Admin holds by default (give it on Roles if credit managers should).

**A payout core banking does not confirm keeps the loan on the books.** In the
pilot, loans whose payout was recorded as failed (`fetch failed`, a 503 page)
were repaid in full by their borrowers: the money had arrived. Now, when core
banking refuses a payout or gives no clear answer, the loan is booked exactly
as a paid-out one (receivables posted, schedule from that day, the provider's
fund charged) and its payout is *Not confirmed*. The borrower is told by SMS
that the bank is checking, and the app says so on the loan. On Disbursements ›
*Not confirmed* (and on the dashboard), finance reconciles each against the
bank statement, with a second person approving:

- *The money reached the borrower*, with the bank's reference: the loan
  carries on as booked, and the borrower gets the usual payout SMS.
- *The money did not reach the borrower*: the loan is reversed — principal,
  fee, tax and every charge since, in one journal — the money is back in the
  provider's fund, and the borrower is told nothing is owed. Refused while
  anything is repaid on the loan (reverse the repayments first).

A request that provably never left the platform (the payout service not
configured, the connection refused) still cancels the loan at once, as no
money can have moved. Interrupted calls (a request left `SENT`) are booked
the same way by the maintenance pass.

A payout now waits up to 45 s for core banking's answer
(`CBS_DISBURSEMENT_TIMEOUT_MS`, at most 55 s, below the 60 s the app and the
console wait), so fewer slow answers end up to reconcile; account lookups keep
`CBS_TIMEOUT_MS` (20 s). Set them in each server's `.env`.
`CORE_BANKING_TIMEOUT_MS` is AppCore's generic integration and does not
apply to the lending module.

1. No migration (the payout status is free text; `UNCONFIRMED` is new).
2. Settings › Lending: *Keep the loan when core banking does not confirm the
   payout* is on by default. Off, a refused payout cancels the loan at once
   and an unanswered one waits for an operator, as before.
3. Notifications › Templates: a new message, *Disbursement being confirmed*.
4. Reconcile daily: until then an unconfirmed loan accrues like any other
   but takes no repayment and sends no due reminder (see the next section);
   a reversal takes every charge back.
5. Reports: an unconfirmed payout counts as paid out (it is on the books) but
   not as *Credited by the bank* until it is confirmed.
6. Simulated core banking (development only) refuses an amount ending in
   `.41` and leaves one ending in `.42` unanswered, to try the flow.

### Reconciliation, product drafts, initial capital and staff e-mails (1 December 2026)

**Nothing is repaid on a loan while its payout is reconciled.** The borrower
app hides *Repay* on that loan (the loan page says they can repay once the
bank confirms), the server refuses a wallet payment for it, and staff cannot
record a repayment on it until it is reconciled (the loan page hides the
button; the request is refused with a pointer to Disbursements). No due
reminder is sent for it either. Reconciling *received* lifts all of this;
*not received* reverses the loan.

**Reconciling asks for the core banking reference only when the money
arrived**, and then requires it; a reversal has none. A payout whose
reconciliation (or resolution) is already waiting for a checker shows
*Awaiting approval* on Disbursements, linked to the request, instead of
offering a second one.

**A new product is saved as a draft at once.** Creating a product, and
changing a draft's pricing, rules or tiers, no longer needs a checker: no
borrower sees a draft. The one approval is activation, and the checker then
sees the whole product (pricing, rules, tiers). While that request waits, the
draft cannot be changed, so what is approved is what goes live. Every change
to a live product (pricing, rules, tiers, deactivation) still needs approval.
Requests made before this change (*Create product*) can still be approved.

**A provider can be created with its initial capital.** *New provider* takes
an optional initial capital and the bank's reference for the transfer; once
the provider is approved, the capital is posted to its fund (Cash / Capital)
in the same step, so it can lend as soon as it has an active product. Later
capital still goes through Accounting › Capital.

**Staff are e-mailed about work waiting for them** (SMS & email › *Email*,
next to the SMS tabs; the page was *SMS notifications*). Three e-mails, each
editable (subject and text) and switchable, each logged per recipient:

- *Payout to reconcile*: a payout core banking did not confirm, loan booked.
- *Payout to resolve*: a payout with an unknown outcome, loan not booked.
- *Application to review*: an application waiting for a loan officer.

Each goes to the active staff who hold the right to act on it
(*Disbursements › update*, *Applications › approve*) and whose provider and
branch the record belongs to — the same people the approval queue would
show it to. Change requests are not repeated here: AppCore already e-mails
checkers, by their own notification settings. When nobody could be sent an
e-mail, the log says so.

1. Back up the database, then `npm run db:setup`: the migration
   `20261201200000_staff_email_alerts` adds two tables (`StaffEmailTemplate`,
   `StaffEmailLog`) and changes no existing data.
2. E-mail goes out through AppCore's mail settings in `.env`
   (`MAIL_TRANSPORT=smtp`, `MAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, …). With
   the development transport (`log`) the e-mails are written to the server
   log only, and the Email tab says so.
3. Staff need an e-mail address on their account (Users).

### E-mail links, repayment limits and the disbursement switch (9 December 2026)

No migration. Deploy the backend and the frontend together.

**The links in e-mails** (staff alerts, approvals, password resets) opened the
server's own address, `localhost:3000` where the environment names no other.
SMS & email › *Email* › **Website address** now sets it (also under Settings ›
E-mail). Password resets use it, so a change takes a second person's approval.
Left empty, links use the server's address as before.

**A repayment is never more than the loan owes.** Staff: checked on the day the
money was paid, in the form, when the request is sent and again when it is
approved (the loan may owe less by then; the request then fails and nothing is
posted). Staff cannot record a repayment while the borrower is paying from the
wallet, and the borrower cannot pay while a staff repayment waits for approval.
A balance under 1.00 can be paid. Money the wallet took beyond the balance is
still held for refund.

**Send disbursements to core banking, switched off,** now stops lending: nobody
can apply, for an instant or a reviewed loan, and no application can be
approved (it can be rejected). Before, loans were approved and waited in the
queue. Loans approved earlier still wait there; applications waiting for
documents stay waiting, and their time limit keeps counting.

## Operations

| Task | How |
|---|---|
| Maintenance (expire wallet payments, send queued disbursements, accrue, reminders) | Runs inside the backend every `WORKER_INTERVAL_SECONDS` on AppCore's job scheduler (one instance at a time). With `LENDING_MAINTENANCE_JOB=false`: `POST /api/cron/tick` with `x-cron-secret`, or `npm run cli -- lending:maintenance [--watch]` |
| Ledger check (alert on a non-zero exit) | `npm run cli -- lending:ledger-verify` |
| Accrue the whole book now | Accounting › Run accruals (platform finance staff), or `lending:maintenance` |
| Who works for which provider, branches and districts | Lending governance › Lending staff (needs `users:update`; the person's sessions end so the change applies at once). See *Branches and districts* |
| A borrower's branch | Core banking names it. Where it does not, or is wrong: the borrower's page › Change branch (staff of every branch only, audited) |
| Payments the wallet took but nobody confirmed | Repayments › Not booked: settle from the bank's reference (maker–checker) |
| Collected income and tax moved out of a fund | Accounting › Transfers (maker–checker). Principal is not part of it. Income collected before this version was not set aside, so the register starts at zero |
| SMS campaigns | SMS notifications › Campaigns. Sent by the maintenance pass after a second person approves, inside the daily limit and hours under Settings › Lending › Notifications. A message that failed is never sent again; five failures in a row pause the campaign |
| Bank records for scoring | Read in the background, `CBS_STATEMENT_WORKERS` at a time, from the account the borrower chose (every verified account until they choose). Settings › Lending: refreshed after 24 hours, not used for a decision after 31 days |
| Lending settings | Administration › Settings › Lending (platform, payments, notifications). Settings marked with a shield go to a checker |
| Demo data | `npm run cli -- lending:seed-demo [--reset]` (refused in production) |

Daily reminders are claimed once per business day in the same `SystemSetting`
rows SME used (`job.reminders.lastDay`), so a restart or a second instance
never sends them twice, and the switch from SME does not resend that day's.

### Reads and locks

| Topic | How it works |
|---|---|
| Deadlocks | Transactions that move money or a loan start over, up to twice, when SQL Server picks them as the deadlock victim (`RETRY_DEADLOCKS`). They call nothing outside the database, so starting over repeats nothing |
| `READ_COMMITTED_SNAPSHOT` | **A decision for the database team; nothing here changes it.** Off (SQL Server's default), a reader waits for a writer and two simultaneous requests deadlock more often; gebeya-new measured two simultaneous orders failing five times out of five with it off. On, readers see the last committed version and `tempdb` carries the row versions. The lending locks (`sp_getapplock`) and version checks do not depend on it. To turn it on, in a maintenance window: `ALTER DATABASE [SMEDB] SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE`. `npm run cli -- db:status` shows the current state |
| Audit records | One the database refuses is kept in `AUDIT_FALLBACK_DIR` (signed, on a persistent volume) and written to the trail later with its own id and time; the hash chain is extended, never rewritten. A line altered on disk is set aside in `rejected.ndjson` |

### Branches and districts

A borrower has one home branch: the branch core banking names for the account
opened first, or the one staff set. Their applications, loans, repayments,
receipts and documents belong to it through them. A district is the branches
under one item of the list the `branches` list points to.

| Who | Sees |
|---|---|
| Staff without units | Every branch, and borrowers whose branch is not known yet |
| Staff with branches or districts | Those branches' borrowers, loans, applications, documents, repayments, messages, reports, exports, PDFs and maker–checker requests; another branch's record answers 404. A branch opened later in their district is seen at once |
| Also confined to a provider | What is both |

- An account given a branch under Users works for that branch from then on, in
  the same transaction (`StaffScopeAttributes.placed`). Accounts whose roles
  grant one of `WITHHELD_PERMISSIONS` (administrators, auditors) are left at
  every branch, and so are accounts without a branch. Moving an account to
  another branch moves the limit with it, unless Lending staff has set
  something else. Accounts made before this keep what Lending staff shows.
- What has no branch is refused to staff of some branches: accounting,
  transfers, customer lists, scoring, campaigns, the income and fund reports,
  and the fund figures on the dashboard. Products and providers stay readable.
- Confined staff (to a provider or to branches) never have `audit:read`,
  `compliance:*`, the permissions that manage users and roles,
  `settings:manage` or `reference-data:manage`, whatever their roles grant
  (`WITHHELD_PERMISSIONS`): with those they could read, or give themselves,
  what they are kept from.
- The scope travels in the access token as `lendingUnits`; districts are
  resolved to branches when a query runs. Queries are confined in SQL
  (`staff-scope.where.ts`), single records by `StaffAccess`. A new endpoint
  that reads lending records must use one of them:
  `test/lending-branches.e2e-spec.ts` walks every staff GET in the contract as
  a branch officer and fails when another branch's number, name or id appears.
- An approval belongs to several slices (`approval_request_scopes`): a provider,
  a branch and its district. Checkers outside them neither see it nor are
  told about it.

### Reports

*Reports* follows what the business team asked of the SME-L report page over
the nine months of the pilot (the `Soltony/Loan` repository, remote `main`
8bae47d of 7 November 2026), built on this platform's ledger and stored
balances instead of replaying each loan.

- **One view for every tab**, kept in the URL so it can be shared: a period
  (today, this week, this month, last month, a chosen month, this quarter,
  this half-year, this year, the last 30 days, all time since the first
  loan, or a range of days), a provider, a branch or district, and a search
  by name, phone number (any the borrower has used), account, loan or receipt
  number. Periods end on the business date, never in the future. Tabs that
  show the book today (aging, portfolio, products) say the period does not
  apply.
- **Headline figures above every tab**: disbursed and collected in the
  period; outstanding, overdue (with PAR) and non-performing (90+ days)
  today.
- **The tabs**, in the pilot's order: overview, loans, disbursements,
  repayments, collections, fund utilization, aging and classification, the
  NBE report; then portfolio, income and products. Long lists are paged and
  ordered by the server, and their totals row covers every page.
- **Loans** lists every loan paid out in the period with what it still owes
  and where it stands: current, overdue, non-performing (from the provider's
  NPL threshold), paid off or written off. The pilot's "Provider loans" and
  "Borrower performance" listed the same loans and are this one tab.
- **Disbursements** has one row a loan, however many attempts it took: the
  debit and customer accounts, what was asked, what core banking confirmed it
  credited, and the difference.
- **Collections** has a row per provider and day, next to the principal still
  owed at the end of that day and the loans owing it, read from the ledger's
  Loans receivable (exact for any day, whatever happened since).
- **Exports**: each tab as Excel or CSV with its filters and order; any set of
  reports as one Excel workbook, a sheet each (`GET /lending/reports/workbook`,
  audited like every export). An export that would pass 50,000 rows is refused
  rather than cut short.
- **The NBE report's export is the National Bank's template**, column for
  column (see [Decisions](#decisions)).
- Income and fund utilization come from a provider's accounts, which have no
  branches: staff of some branches do not see them, and they cannot be
  narrowed to a branch.

Changed for API callers: `reports/providers` is now `reports/options` (with the
branches and districts, and the business date); the `receipts` export is
`repayments`; `reports/disbursements` answers one page of loans with totals
instead of every attempt.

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
| `kernel/` | Shared ports and adapters: locks (`sp_getapplock`, order borrower → provider funds → loan), document numbers (SQL Server sequences), core banking (+ simulator), payment gateway, super app, SMS, borrower files, borrower sessions, rate limits, staff scope, lending settings and audit trail |
| `ledger/` | Chart of accounts, journal posting, trial balance, verification, capital, tax remittance |
| `catalogue/` | Providers (+ terms, funds), products (+ tiers, status, loan cycle), taxes, document types, customer lists, credit scoring |
| `borrowers/` | Identity across phone numbers, verified accounts, core-banking profile, documents and their review, phone change, sign-in |
| `origination/` | Eligibility (a pure decision), provider credit, applications and review, loan creation, disbursement with the three-valued outcome and its resolution |
| `servicing/` | Loan view, accrual, repayments (wallet, manual), reversal, write-off, refund, the gateway callback |
| `notifications/` | SMS templates (en/am), delivery log |
| `campaigns/` | SMS campaigns: groups, preview, approval, sending, opt-out |
| `borrower-app/` | The borrower API, behind its own session guard |
| `operations/` | Maintenance pass, cron tick, payment callback, manual accruals |
| `reports/` | Dashboard and the eleven reports (pure figures over a query port), CSV and Excel exports, several reports as one workbook (see [Reports](#reports)) |
| `staff/` | Provider, branches and districts of staff accounts |
| `adoption/` | The one-off steps for an SME database (CLI) |

Every change to money, pricing or who a borrower is goes through AppCore's
approval gate: the controller answers `202` with a ticket, the change runs
when a checker with the right permission approves it, and each handler
presents the change to the checker as labelled before/after rows (compared
with the record as it is now when it has moved since the request).
Confined staff only see the requests of their provider and their branches.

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
Borrower screen → hook → /api/app/…      (sealed session id)           → /api/v1/lending/app/…
Scheduler       → POST /api/cron/tick        → /lending/cron/tick        (x-cron-secret)
Gateway         → POST /api/payment/callback → /lending/payment/callback (its own signature)
```

Borrower sessions live on the server, in the key/value store (Redis in
production), encrypted with `SESSION_SECRET`; the super-app token stays there.
The session id comes back from the backend inside the response envelope
(`meta.borrowerSession`, so payload encryption covers it); the BFF seals it into
an httpOnly cookie (`sme.borrower`, `__Host-` prefixed in production) and strips
it, so the browser never holds it. Signing out ends that session and blocking a
borrower ends all of theirs, on the next request. While Redis is down borrowers
are told to try again (503); nobody is signed out, and staff cannot sign in
either, so monitor it like the database. Deploying this release signs borrowers
out once.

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
| Look and feel | gebeya-new's super-app mini app, applied on 26 Nov 2026: a warm page with white rounded cards, NIB gold or the lender's colour for the main action, a header that stays on top, a tab bar on the four top-level screens (Home, Loans, Applications, Me) with "Due" on Loans, and a loan, an application or a product opened full screen with a back arrow and its main action in a bar at the bottom. Choices and confirmations (repaying, terms, the confirmation, the account paid into, a document) open as sheets from the bottom. The kit is `features/lending/borrower/mini` (`ui.tsx`, `mini-shell.tsx`, `mini-app.css`); the gold colours are `--color-gold*` in `globals.css`. Light only, like the mini app: a staff member's dark mode does not reach it. gebeya-new's shop, orders, buy-now-pay-later and referral points were not brought over: SME has no marketplace |
| Lender colours | The lender's colour (`colorHex`) fills its card (with gebeya-new's honeycomb), its buttons and the tiles of its plans, with dark or white text by contrast; as text on white it is deepened until it reads at 4.5:1. `/loans` names the lender without its id, so the list takes the colours of the home screen's lenders, by name; an unknown lender is NIB gold |
| Repaying | A sheet with the amount in large type and a keypad (the phone's keyboard stays down; a physical one types into it), picks for what is due now, the next payment and everything, and what is left after paying. The first digit replaces an amount filled in for the borrower; delete edits it. "Repay" on the home screen and the loans list opens it on arrival (`/loans/{id}?pay=1`). Pay is disabled while a payment starts, and gone while one waits for the PIN |
| Applying | The amount in large type with its cost underneath, then the account in use ("Change" opens the account chooser) and the lender's terms. "Review and apply" opens the terms first when they have not been accepted, then the confirmation |
| The account in use | As in gebeya-new: the borrower chooses one of the verified accounts the bank lists for their number (`PUT /lending/app/accounts/chosen`, under the borrower's lock, audited as `BORROWER_ACCOUNT_CHOSEN`, saved as `BorrowerAccount.chosenAt`). Loans are paid into it and credit scoring reads its bank records only (see [Decisions](#decisions)). With several accounts and none chosen, home and the application ask in a sheet that cannot be skipped; an only account is in use without asking. The lender's card shows it with "Change account", the profile marks it "In use", and so does the console's borrower page, with when it was chosen. Loading the accounts from the bank keeps the choice while the bank still lists that account; merging two borrowers keeps the survivor's. The application API still accepts any verified account of the borrower, as before |

## Decisions

| Topic | Decision |
|---|---|
| Database | The existing SME SQL Server database, adopted in place. AppCore's PostgreSQL-specific pieces were rebuilt for SQL Server: the audit hash chain (sequence, app locks, T-SQL trigger), JSON columns as text, sequences, app locks |
| Money | Integer minor units end to end: in the API (`principal: 1000000` is 10,000.00), in the screens until they are formatted. Amounts typed by people travel as decimal text |
| Permissions | `lending.<area>:<action>`, granted on AppCore's Roles page. The lending roles hold AppCore's `approvals:approve` where they check changes |
| Pending SME change requests | Reported by `lending:migrate-staff`, not converted: SME's payloads do not map one-to-one onto the new handlers, and a checker should see the change in the form it will run in |
| Reminder claims | In SQL Server (`SystemSetting`), not the key/value store: durable across restarts without Redis |
| Lending approvals and settings screens | Retired: the console links to AppCore's Approvals and Settings, which now show presentation rows, units and approval-gated settings |
| Branch of a loan | Follows the borrower, not the account paid into or the officer: one fact to keep right, and moving a borrower moves everything |
| Unknown payout outcomes | A core-banking answer that is neither a clear success nor a clear failure is `UNKNOWN`: the money stays reserved until staff resolve it (maker–checker) |
| Collected income | Set aside on the ledger with each repayment, so the transfer register can never move more than was collected |
| Request body limit | `BODY_LIMIT=16mb`: uploads (documents, customer lists, data sets) travel as base64 JSON |
| A loan's standing | The pilot read "defaulted" as more than 60 days past due. Here a loan is non-performing from its provider's NPL threshold (`nplThresholdDays`, 90 by default), the setting that already marks NPL borrowers, so a loan reads the same on every screen |
| NBE loan return | The export keeps the regulator's template column for column, as the pilot submitted it. What the platform does not keep is blank (gender, zone, woreda, kebele, house number); the facility type comes from the product's name (the pilot's rule); National ID and TIN from the bank's typed documents by their names; "Other ID No" from the other documents, else the account the loan was paid to, as the pilot reported |
| End-of-day principal | From the ledger's Loans receivable per loan and business date, not worked out from repayments |
| The account scoring reads | Decided on 26 Nov 2026, following gebeya-new: the customer record and statement of the account the borrower chose, and no other. Until they choose, every verified account, as before. Figures remember the account they were read from (`BorrowerCoreBankingProfile.basis`): choosing another one has the bank read it again, and the app shows "checking" meanwhile; figures of another account never decide a loan. The home branch still comes from the account opened first, so choosing does not move a borrower between branches. **This changes credit decisions for borrowers with several accounts once they choose; confirm it with the business team before going live** |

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

Last run on 25 Nov 2026, after the changes adopted from the two pilots, except
the last three rows: the smoke test dates from 24 Nov 2026 and the last two
from the migration.

| Check | Result |
|---|---|
| Backend `npm run check` (typecheck, lint with no relaxed rules, unit tests, contract drift) | Pass: 78 files, 723 tests (was 57 files, 435) |
| Backend API e2e (`npm run test:e2e`, throwaway SQL Server database `*_test`) | Pass: 15 files, 265 tests (was 10 files, 108) — AppCore's suites plus catalogue, staff flows, borrower app, operations, reports, payments, transfers, campaigns, branches and the security pack. No difference between the migrated database and the schema; every journal balances |
| Frontend `npm run check` (contract, typecheck, lint, format, tests, config, i18n, route access) | Pass: 77 files, 1249 tests (was 66 files, 1079); translations complete, no warnings |
| Frontend production build | Pass, on Next.js 16.4.6. The built console was opened in Chrome as a Super Admin and as a branch officer |
| Security regression pack (`npm run test:security` in both projects) | Pass: 78 cases ([docs/security](docs/security/security-regression.md)) |
| Browser-level smoke through the BFF (`node tools/migration/e2e-smoke.mjs`), backend and `next start` against a throwaway `*_test` database with `lending:seed-demo` | 76/76: every console and borrower page, maker–checker round trip with presentation rows and self-approval refused, capital, product activation, borrower sign-in, documents, apply → disbursed, repay, CSV export, CSRF refusal, access denials, sign-out, machine endpoints |
| On the existing `SME_L` database (read-only), at the migration | Migrations up to date; `lending:ledger-verify` 40/40; `lending:migrate-staff --dry-run` clean |
| Demo seed through the real services (`lending:seed-demo`), at the migration | 12 loans in every state; ledger 40/40 |

The [reports](#reports) taken from the pilot, on 26 Nov 2026: backend typecheck,
lint, unit tests (84 files, 791 tests) and contract drift pass; the API e2e
suite passes (15 files, 278 tests), with the reports spec on a provider and
loan of its own and the branch walk over every staff `GET`, the new reports
included; the frontend checks pass (79 files, 1295 tests, translations
complete) and so does its production build. The screens have not yet been
opened in a browser.

The borrower app's [new look](#the-borrower-app), on 26 Nov 2026: the frontend
checks pass (81 files, 1312 tests, translations complete) and so does its
production build. Every borrower screen was opened in headless Chrome at phone
size (390 × 844), in English and Amharic, against a backend on a throwaway
database with `lending:seed-demo`: sign-in, home with two lenders, the loans
list, an overdue installment loan, a wallet repayment through to its receipt,
applying through the terms and the confirmation to a loan paid out, an
application in review, the profile, and a written-off borrower. No page
error. The one failed request is the app's call to `/api/settings/public`,
which needs a staff session (401), so amounts use the default money format,
as before.

The [account in use](#the-borrower-app), on 26 Nov 2026: backend typecheck,
lint, unit tests (84 files, 802 tests) and contract drift pass; the API e2e
suite passes (15 files, 279 tests) on a throwaway `*_test` database; the
frontend checks pass (81 files, 1318 tests, translations complete). In headless
Chrome against a throwaway database: a new borrower with two accounts is asked
in a sheet that neither Close nor Escape dismisses, then sees the chosen account
on the lender's card, in "Change account", on the profile and on the
application. The console's "In use" badge was checked through the API, not
opened in a browser.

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
