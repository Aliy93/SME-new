# Lending on AppCore — rebuild plan (no shortcuts)

Target: the lending backend in AppCore's architecture (domain / application /
infrastructure / presentation per feature, ports for every dependency, use
cases, Prisma repositories, controllers with Zod DTOs and permission
decorators, maker–checker through AppCore's gate), and every screen on
AppCore's UI kit (DataTable, forms, overlays, TanStack Query hooks, i18n).
SQL Server, existing SME database in place.

## Done
- [x] SQL Server: AppCore schema + lending tables as they exist; baseline + framework migrations; db-setup adopts an existing SME database
- [x] Audit chain on SQL Server (sequence, app locks, T-SQL trigger)
- [x] Staff migration (SME users/roles/scopes → AppCore), bcrypt verify + rehash
- [x] Framework: PRINCIPAL_ATTRIBUTES (providerId scope in tokens)
- [x] Framework: approvals — scope, mandatory, checker in execute, present()
- [x] Framework: settings — sensitive (maker–checker), unit

## Backend
- [x] Domain layer free of zod/node/env (validators return FieldIssue[]); relaxed lending ESLint override removed
- [x] Old shim moved out of src to tools/migration/first-port/legacy-lending (reference only)
- [x] Scripts → AppCore CLI commands (src/cli/commands/lending.commands.ts): lending:maintenance [--watch], lending:ledger-verify, lending:backfill-phones, lending:migrate-documents, lending:migrate-staff [--dry-run] (adoption/ feature), lending:seed-demo [--reset]
- [x] BODY_LIMIT 16mb in env templates (base64 uploads of 10 MB files)
- [x] Framework: describeExternalFailure (status/body/reached) on external client
- [x] Framework: TransactionManager.afterCommit
- [x] Config: `lending` section in AppConfig (env → typed), dev switches, calendar
- [x] Kernel ports + adapters: locks, numbering, core banking, payment gateway, SMS, document storage, borrower session tokens, staff scope, lending settings (AppCore settings), audit
- [x] Catalogue: providers (+terms, funds), taxes, document types, products (+tiers, status, eligibility lists), scoring (model, data sets) — catalogue/, e2e test/lending-catalogue.e2e-spec.ts
- [x] Ledger: chart, posting, trial balance, verification, capital, tax remittance — ledger/
- [x] Borrowers: identity/phones, accounts, core-banking profile, documents (review), phone change, sign-in service — borrowers/
- [x] Origination: eligibility, provider credit, applications (submit/review/cancel), loan creation, disbursement (+resolve) — origination/
- [x] Servicing: loan view, accrual, repayments (manual), gateway payments + callback, reversal, write-off, refund — servicing/
- [x] Operations: maintenance pass on JOB_SCHEDULER, cron tick, payment callback (+ legacy path), manual accruals; daily claims in SystemSetting — operations/, e2e test/lending-operations.e2e-spec.ts
- [x] SMS notifications: templates, logs, BorrowerNotifier port — notifications/
- [x] Reports + dashboard (query port + pure figures + CSV exports, audited) — reports/, unit + e2e test/lending-reports.e2e-spec.ts
- [x] Borrower API: connect/test-login/logout, me, products, eligibility/quote, provider credit, applications, loans, repay, payments, documents, accounts — borrower-app/, e2e test/lending-borrower-app.e2e-spec.ts
- [x] Approval handlers for every lending change (scope, present); undecided SME PendingChange rows are reported by lending:migrate-staff (resubmitted, not converted)
- [x] Staff provider scope: GET/PUT /lending/staff-scopes (users:read / users:update; ends the person's sessions) — staff/
- [x] Remove old shim (endpoints, views, http, old services)
- [x] Tests: unit (384) and e2e per feature (103): catalogue, borrower app, staff flows, operations, reports

## Frontend
- [x] Contract exported and regenerated (195 operations, 110 schemas) — contracts/openapi.json, frontend/src/shared/api/contract.gen.ts
- [x] Lending feature folders (features/lending): BFF route factories (lending-route.ts) + one-line routes per contract operation, TanStack hooks per resource, components per screen, i18n en/am
- [x] Console screens on AppCore UI kit: dashboard, applications, loans, disbursements, repayments, borrowers, documents, SMS, providers, products (+editor, tiers, quote), customer lists, credit scoring, document types, taxes, accounting (+ledger), reports (9 tabs + CSV), lending staff
- [x] Approval detail renders presentation rows (features/approvals/components/approval-presentation.tsx)
- [x] Settings screen: unit in labels, shield on sensitive keys, "sent for approval" feedback
- [x] Borrower app on AppCore UI kit: connect (+test sign-in), home, apply, loans + wallet repay, applications, me (accounts, documents, language); session in envelope meta → sealed cookie
- [x] SME UI copies moved out of src to tools/migration/first-port/legacy-lending-ui (reference only); legacy CSS removed

## Finish
- [x] CI (.gitlab-ci.yml) on SQL Server (test_backend, migration_check, dast_api); compose files; db-backup.js; docs; MIGRATION.md — CI jobs not yet run in GitLab
- [x] GitHub Actions (.github/workflows/ci.yml): the test stage on every pull request and push to main, where the code is hosted — first run happens on the first push of the workflow
- [x] Full gates (backend 384 + 103 e2e, frontend 1046 + build), BFF smoke 76/76, ledger verify 40/40 on SME_L (read-only)
