# Security regression pack

One block of automated tests per finding of the assessment of the sister project
(gebeya-new), plus the cases of the UAT security sheet that a machine can check.
A change that reopens a finding fails the build.

| Where | Command | Needs |
|---|---|---|
| `backend/test/security.e2e-spec.ts` (the API over HTTP) | `npm run test:security` in `backend/` | A throwaway SQL Server database (name ending in `_test`, `_ci` or `_e2e`) |
| `frontend/src/security-regression.spec.ts` (BFF, headers, cookies) | `npm run test:security` in `frontend/` | Nothing |

Both also run with the other tests (`npm run test:e2e`, `npm test`), in GitHub and GitLab.

**Report for the assessor:** run both with `CI=1`, then
`node tools/security/report.mjs > security-report.md`. It lists every case with its
result and exits with 1 when one failed or none was found. The GitHub jobs put the same
report in their summary.

## Findings

| Finding | What is proved | Also covered by |
|---|---|---|
| CWE-285 improper authorisation | Every staff endpoint answers 401 without a sign-in and 403 to a role that does not grant it (all endpoints, read from the code). Accounts above the caller cannot be changed, reset or deleted. A maker never decides their own request. | `open-endpoints.spec.ts` (reviewed list of the endpoints open to any signed-in user or to nobody signed in), `staff-account.rules.spec.ts`, `users-roles-approvals.e2e-spec.ts`, `lending-branches.e2e-spec.ts` (every staff GET, asked by a branch officer) |
| VA-001 value outside its range | Tax rates outside 0–100, amounts that are zero, negative, in exponent form or too precise, and unknown fields are refused. | Domain specs; the same checks run again at approval |
| VA-003 double extension, disguised file | Content decides what a file is; a script, executable or markup extension anywhere in the name is refused; SVG must be a plain drawing. Icons, logos, customer lists here; documents and receipts in the specs opposite. | `uploads.spec.ts`, `platform-logo.spec.ts`, `provider-icon.spec.ts`, `lending-payments.e2e-spec.ts` |
| CSRF | No token, a forged token, another session's token, another origin, `Origin: null` and a broken origin are refused with 403, on staff and borrower routes. The token cookie is httpOnly, same-site strict and `__Host-` prefixed in production. | `bff-routes.spec.ts` (every route), `api-fetch.spec.ts`, `api-route.spec.ts`, `proxy.spec.ts` |
| Headers | CSP with a nonce for scripts and `<style>`, no outside origin, no framing; HSTS, nosniff, COOP, CORP, Referrer-Policy, Permissions-Policy. The API sends its own strict set and is never cached. | `security-headers.spec.ts` |
| Sessions | Sign-out and forged tokens; staff sessions end on role, branch, permission and password changes; borrower sessions end at sign-out and on a block. A borrower session opens no staff endpoint and the reverse. | `staff-user.use-cases.spec.ts`, `role.use-cases.spec.ts`, `kv-borrower-sessions.spec.ts`, `lending-borrower-app.e2e-spec.ts` |
| Payments | A confirmation without the gateway's authorization, or for a payment nobody started, books nothing; the scheduler needs its secret. | `lending-payments.e2e-spec.ts` (amount mismatch, repeats, the same bank reference twice), `core-banking-data.spec.ts` (what counts as paid) |
| HTML in fields | A tag in any field of any request body is refused. | `plain-text.spec.ts` |
| Errors | Malformed, oversized and SQL-looking input get a 4xx with no stack, path, query or library name. | `app.e2e-spec.ts` |
| Framework and version | No `X-Powered-By`, no `window.next.version`. | |
| One-time codes | No code reaches a log; without an SMS provider the SMS factor is refused. | `sms.mfa-provider.spec.ts` |

## Not covered by a test

| Topic | Why | What to do |
|---|---|---|
| Unsigned payment confirmations in production (recommendation 1.3) | Decided against on 25 November 2026. Confirmations are refused unless signed by default, but `PAYMENT_CALLBACK_STRICT=false` is still possible in production | Tell the assessor, and keep the two-way check (amount, payer, transaction) that the tests prove |
| TLS, cipher suites, HSTS preload, WAF | Set at the reverse proxy | Scan the deployed host |
| Sign-in limiter of the web tier | Counts in memory, per instance | Run one web instance, or rely on the API's account lockout |
| Super-app token check | Done by the super app | Its owner's assessment |
| Dependency advisories | Change daily | `npm audit` in both packages (0 on 25 November 2026), Dependabot |
