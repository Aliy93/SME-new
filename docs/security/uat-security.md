# UAT: Security

**System:** SME Lending (SME-new). **Template:** the *Security* sheet of gebeya-new's UAT
workbook (11 cases), with this system's screens. Cases 12–19 were added for this system.

*Automated result* comes from the security regression pack on **25 November 2026**
(78 cases, all passed; see [security-regression.md](security-regression.md)). *Manual result*,
*tester* and *date* are for the person who runs the case on the UAT environment.

| No. | Test case | Steps | Expected result | Automated result | Manual result | Tester, date | Comments |
|---|---|---|---|---|---|---|---|
| 1 | Open a console page without signing in | Signed out, open `/admin/loans`; call `/api/lending/loans` | Redirected to the sign-in page; the call answers 401 | Pass (every endpoint) | | | |
| 2 | Use a borrower sign-in on the console | Signed in to the borrower app, open `/admin`; call `/api/lending/loans` | Access refused | Pass | | | |
| 3 | Look at the browser's storage after signing in | Staff and borrower: cookies, local and session storage | Sealed httpOnly cookies only; storage holds table and search preferences; no token | Pass | | | Check `Secure` and the `__Host-` prefix on the HTTPS host |
| 4 | Send a change without the security token | Replay a POST without `x-csrf-token`, then from another origin | 403 both times | Pass | | | |
| 5 | Cause a server error | Send malformed JSON; put `' OR '1'='1` in a search | A general message; no stack, SQL or file name | Pass | | | |
| 6 | Open another borrower's loan | As borrower A, open B's loan number and application | Not found | Pass (API) | | | |
| 7 | Provider staff open another provider's data | As staff confined to provider P1, open a P2 loan, document and report | Not found or refused | Partly (staff flows) | | | Use two providers |
| 8 | Change a price or amount in the browser | Change the amount of an application or repayment in the request | Limits and prices come from the server; a different paid amount is not booked | Pass | | | |
| 9 | Upload a renamed file of the wrong type | Rename an `.exe` to `.pdf`, and a PDF to `x.php.pdf`; send as document, receipt, icon, logo, customer list | Refused everywhere | Pass | | | |
| 10 | Test shortcuts in production | `ALLOW_TEST_LOGIN`, `CBS_SIMULATE`, `BUSINESS_DATE_OVERRIDE` on, `NODE_ENV=production` | All ignored; `/connect?test=1` signs nobody in | Pass (configuration) | | | Run on the production build |
| 11 | Security headers | Inspect `/login`, `/admin`, `/home` and `/api/...` | CSP, HSTS (HTTPS), nosniff, no framing | Pass | | | Check at the reverse proxy too |
| 12 | Take over a higher account | As a user administrator, change the e-mail or reset the password of a Super Admin | Refused and audited | Pass | | | |
| 13 | Rights taken away | Remove a permission from a signed-in user's role | They are signed out; the old rights no longer work | Pass | | | |
| 14 | Block a borrower who is signed in | Block them on the borrower page | Their next tap asks them to reopen the app; signing in is refused | Pass | | | |
| 15 | Repeat a payment confirmation | Send the gateway's confirmation twice | Booked once | Pass | | | |
| 16 | Use one bank reference twice | Record by hand a reference that is already on a receipt | Refused, naming the receipt | Pass | | | |
| 17 | Branch staff open another branch's loan | As staff of branch A, open a branch B borrower, loan, document, receipt, statement PDF, report, export and approval | Not found, or nothing of branch B in it | Pass (branch suite) | | | Use two branches of one district and one of another |
| 18 | District staff | As staff of a district, open loans of two of its branches and one outside it | The two are there, the third is not | Pass (branch suite) | | | |
| 19 | Step outside a scope | As confined staff whose role holds every permission, open the audit log, create a user, change one's own branches | Refused | Pass (branch suite) | | | |

| | Name | Signature | Date |
|---|---|---|---|
| Tester | | | |
| Business owner | | | |
| Information security | | | |
