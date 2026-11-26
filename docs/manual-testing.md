# Manual: check the whole system by hand

**System:** SME Lending (SME-new), version of 25 November 2026 (`cc2ccee` and the fixes made after it).

Follow the parts in order. The exact amounts are right only on a **fresh test database, on the day you seed it**,
because later checks change the data.

In the last column write **OK**, or **NO** with what you saw. Report a problem by its number, for example "K4".

| Time you have | Do |
|---|---|
| 20 minutes | Part 1, Part 2, Part 3 |
| 1 day | Everything |

---

## Part 1. Prepare

### 1.1 Use a separate test database

Do not test on `SMEDB`: the checks write off loans, move money and change dates, and the audit log cannot be cleaned.

1. Open `backend/.env`. In `DATABASE_URL` change only the database name: `database=SMEDB` → `database=SME_manual_test`.
   Change it back when you finish.
2. Check these lines in `backend/.env`:

   ```
   ALLOW_TEST_LOGIN=true
   CBS_SIMULATE=true
   BUSINESS_DATE_OVERRIDE=
   APPROVAL_ACTIONS=roles.create,roles.update,roles.delete,users.update,users.delete
   ```

3. In `frontend/.env.local` set `AUTH_URL=http://localhost:3100` (the port of `npm run dev`).

### 1.2 Create the data

PowerShell, window 1:

```powershell
cd C:\Users\Hp\Desktop\proj\SME\SME-new\backend
npm run db:setup                       # creates the database
$env:SEED_PASSWORD = 'CHOOSE-ONE'      # 10+ characters: upper, lower, digit, symbol. Do not write it in any file
npm run db:seed                        # demo staff, all with that password
npm run db:seed:lending-demo           # 2 providers, 3 products, 8 borrowers, 12 loans
npm run cli -- lending:ledger-verify   # must say: 50/50 checks passed
npm run start:dev                      # http://localhost:5000  (Swagger: /docs)
```

PowerShell, window 2:

```powershell
cd C:\Users\Hp\Desktop\proj\SME\SME-new\frontend
npm run dev                            # http://localhost:3100
```

Wait one minute before you start: a background job sends one waiting loan to the (simulated) bank.

**To start again from zero:** use a new database name (for example `SME_manual2_test`) and repeat 1.2.

### 1.3 Open three browsers

One browser holds one staff person at a time, so use three:

| Browser | For | Address |
|---|---|---|
| Normal window | The **maker** (asks for a change) | `http://localhost:3100/login` |
| Private window | The **checker** (approves it) | `http://localhost:3100/login` |
| Another browser, phone width (F12 → device toolbar) | The **borrower** | `http://localhost:3100/connect?test=1` |

Limits that can stop you (they are correct, not errors): 10 staff sign-ins a minute, 10 borrower test sign-ins in
10 minutes, 5 loan applications in 10 minutes for one borrower, sign-out after 15 minutes without use, 3 sessions per person.

---

## Part 2. People

### 2.1 Staff (all use your `SEED_PASSWORD`)

| User | Role | Use as |
|---|---|---|
| `admin` | Super Admin | Maker for anything |
| `useradmin` | Administrator | Users, roles, **approves settings** |
| `officer` | Loan Officer | Reviews applications and bank documents, records repayments |
| `credit` | Credit Manager | Asks for providers, products, scoring, document types |
| `finance` | Finance | Asks for capital, tax, write-off, refund, reversal, payout fixes |
| `approver` | Approver | **Checker of lending changes** |
| `auditor` | Auditor | Reads everything, changes nothing |
| `manager` | Branch Manager | Users of branch ADD01 only |
| `jdoe` | User | Almost nothing |

### 2.2 Borrowers (sign in at `/connect?test=1`)

| Phone | Name | Branch | What is special |
|---|---|---|---|
| 0910000001 | Abebe Kebede | ADD02 | Good customer, no open loan. Can borrow from all three products |
| 0910000002 | Hanna Tesfaye | BHD01 | No open loan. Working Capital up to 22,500 |
| 0910000003 | Dawit Haile | HAW01 | Two open loans, one is 15 days late |
| 0910000004 | Selam Girma | ADD01 | One open Quick Advance |
| 0910000005 | Yonas Alemu | ADD02 | 11 days late; TIN document rejected |
| 0910000006 | Meron Bekele | BHD01 | New National ID waiting for review |
| 0910000007 | Tewodros Assefa | HAW01 | Application waiting; proforma waiting for the provider |
| 0910000008 | Liya Solomon | ADD01 | Loan written off; cannot borrow |

### 2.3 Products

| Product | Provider | Terms |
|---|---|---|
| Working Capital 30 (WC30) | Addis SME Finance | 1,000–100,000, 30 days, 1 payment, 2% fee, 0.1% a day. Late: 100 once, then 0.5% a day |
| Equipment Loan 90 (EQ90) | Addis SME Finance | 10,000–300,000, 90 days, 3 payments, 1.5% fee, 0.05% a day. An officer reviews. Late: 1% a day |
| Quick Advance 14 (QA14) | Nile Microcredit | 500–5,000, 14 days, 1 payment, 25 fee, 5 a day. Late: 15 a day |

Tax: 15% on fee, interest and penalty.

---

## Part 3. Quick check (20 minutes)

| No. | Do | You must see | Result |
|---|---|---|---|
| S1 | Sign in as `admin` | The Lending dashboard. A warning says test sign-in and simulated core banking are on | |
| S2 | Click every item in the left menu | Every page opens, no error page | |
| S3 | Change language to አማርኛ and back (account menu) | The whole page changes language | |
| S4 | Borrower 0910000001: take Working Capital 30, 10,000 | "Your loan is on its way". You repay: 10,575.00 | |
| S5 | `admin` → Loans | The new loan is at the top, Active, 10,230.00 outstanding | |
| S6 | `officer` → that loan → **Record repayment** 500, cash, reference `QUICK-1` | "Sent for approval"; the balance does not change yet | |
| S7 | `approver` → Approvals → approve it | Approved. The loan now owes 9,730.00 | |
| S8 | `officer` opens `/admin/accounting` | The "no access" page | |
| S9 | `finance` → Accounting → Verification, for each provider | All checks passed | |
| S10 | `npm run cli -- lending:ledger-verify` | All checks passed, exit without error | |

If you go on to Part 4, **start again with a new database first** (1.2), so that the figures match.

---

## Part 4. Full check

### A. Sign-in and my account

Use `jdoe` for A3–A14, so that the other passwords stay as they are.

| No. | Do | You must see | Result |
|---|---|---|---|
| A1 | Open `/admin/loans` without signing in | Sent to the sign-in page; after sign-in, the console | |
| A2 | Wrong password once | "Invalid username or password." It does not say which one is wrong | |
| A3 | Wrong password 5 times for `jdoe` (slowly) | The account is locked for 15 minutes | |
| A4 | `useradmin` → Users → `jdoe` → ⋯ → Unlock account | `jdoe` can sign in again | |
| A5 | Forgot password? → `jdoe` | "Check your e-mail". The link is in the backend window (e-mail is written to the log here). It works **once** | |
| A6 | Open the same link again | "This link no longer works" | |
| A7 | My profile → Security → Change password, with a short one | The list of rules shows what is missing; it is refused | |
| A8 | Change to a good password, then back to the old one | The old one is refused (last 5 are remembered) | |
| A9 | My profile → Security → Set up the authenticator app, scan the QR code | "Two-step verification is on" after a correct code | |
| A10 | Sign out and sign in | It asks for the 6-digit code. A wrong code is refused | |
| A11 | Turn two-step verification off | It asks for the password first | |
| A12 | Sign in on two browsers → My profile → Sessions → Sign out other sessions | The other browser is signed out at its next click | |
| A13 | Do nothing for 14 minutes | "Are you still there?" with a countdown, then signed out at 15 minutes | |
| A14 | Profile → Preferences: density, text size, dark, side panel | Each changes at once and stays after reload | |

### B. The console frame

| No. | Do | You must see | Result |
|---|---|---|---|
| B1 | Press Ctrl+K, type `loans`, then `pasword` | Finds Loans; finds Password in spite of the typing mistake | |
| B2 | Ctrl+K, type a borrower or user name | Only records you are allowed to read | |
| B3 | Dark and light theme | All text is readable on every page you open | |
| B4 | Make the window narrow (phone) | Menu becomes a button; tables scroll inside themselves | |
| B5 | Amharic: open Dashboard, Loans, a loan, Settings | No English words left (but see Part 6), no text like `lending.loans.title` | |
| B6 | Open `/admin/loans/wrong-id` and `/nothing-here` | A clear "not found", no technical text | |
| B7 | Stop the backend window, reload Loans, start it again | A clear error with Retry; works again after Retry | |

### C. Who may open what

Sign in as each person and look at the menu. **Also type the address**: a hidden menu item must be refused too
(you are sent to the "no access" page). `✓` = opens, `–` = refused. Everybody may open Approvals, Notifications and Profile.

| Page | admin | useradmin | manager | auditor | jdoe | officer | credit | finance | approver |
|---|---|---|---|---|---|---|---|---|---|
| `/admin` (dashboard) | ✓ | – | – | ✓ | – | ✓ | ✓ | ✓ | ✓ |
| `/admin/applications` | ✓ | – | – | ✓ | – | ✓ | ✓ | – | ✓ |
| `/admin/loans` | ✓ | – | – | ✓ | – | ✓ | ✓ | ✓ | ✓ |
| `/admin/disbursements` | ✓ | – | – | ✓ | – | ✓ | – | ✓ | ✓ |
| `/admin/repayments` | ✓ | – | – | ✓ | – | ✓ | – | ✓ | ✓ |
| `/admin/borrowers` | ✓ | – | – | ✓ | – | ✓ | ✓ | ✓ | ✓ |
| `/admin/documents` | ✓ | – | – | ✓ | – | ✓ | ✓ | – | – |
| `/admin/notifications` | ✓ | – | – | ✓ | – | ✓ | – | – | ✓ |
| `/admin/providers` | ✓ | – | – | ✓ | – | – | ✓ | – | ✓ |
| `/admin/products` | ✓ | – | – | ✓ | – | ✓ | ✓ | – | ✓ |
| `/admin/credit-scoring` | ✓ | – | – | ✓ | – | – | ✓ | – | ✓ |
| `/admin/document-types` | ✓ | – | – | ✓ | – | – | ✓ | – | ✓ |
| `/admin/taxes` | ✓ | – | – | ✓ | – | – | – | – | ✓ |
| `/admin/accounting` | ✓ | – | – | ✓ | – | – | – | ✓ | ✓ |
| `/admin/reports` | ✓ | – | – | ✓ | – | ✓ | ✓ | ✓ | ✓ |
| `/admin/staff`, `/users` | ✓ | ✓ | ✓ | ✓ | ✓ | – | – | – | – |
| `/settings` | ✓ | ✓ | – | ✓ | – | – | – | – | ✓ |
| `/roles`, `/reference-data`, `/audit`, `/compliance` | ✓ | ✓ | – | ✓ | – | – | – | – | – |

| No. | Do | You must see | Result |
|---|---|---|---|
| C1 | Compare the table for all nine people | The same | |
| C2 | `auditor`: open a loan, a provider, accounting | No button that changes anything | |
| C3 | `jdoe` → Users | Only `jdoe`'s own record | |
| C4 | `manager` → Users | Only users of branch ADD01 | |
| C5 | `jdoe` and `manager` → Lending staff; then open `/api/lending/staff-scopes/<id of admin>` | Only their own people; the address answers 403 (find the id under `admin` → Audit log → an event of `admin` → User ID) | |

### D. Read the demo data (figures)

Sign in as `admin`. Do this part **before** the parts that follow.

| No. | Where | You must see | Result |
|---|---|---|---|
| D1 | Dashboard | Outstanding **226,526.38** · 6 active loans · Available to lend **6,300,525.45** · NPL borrowers **0** · Disbursed today **8,000.00** · Collected today **0** | |
| D2 | Dashboard → Loans by status | Active 6, Paid off 4, Written off 1, Disbursement failed 1. Ledger: Balanced | |
| D3 | Dashboard → Needs attention | 1 application, 1 document. Both links open the right page | |
| D4 | Loans | 12 loans, with the amounts below | |
| D5 | Loans → Overdue only | LN-000005 (11 days) and LN-000006 (15 days) | |
| D6 | Loans → search `Hanna`, then `LN-000004`, then an account number | The right loans each time | |
| D7 | Loan LN-000005 | Principal 25,000.00 + interest 750.00 + fee 500.00 + penalty 1,475.00 + tax 408.75 = **28,133.75** | |
| D8 | Disbursements | 11 succeeded, 1 failed ("Account is dormant (demo).") | |
| D9 | Repayments, from 4 months ago to today | 8 receipts, received **188,525.45**. RC-0000007 is Reversed and is not in the sum | |
| D10 | Borrower page of Dawit | 3 loans, branch HAW01 "from core banking", worst 15 days past due | |

| Loan | Borrower | Product | Status | Outstanding |
|---|---|---|---|---|
| LN-000012 | Dawit | WC30 | Active | 8,184.00 |
| LN-000011 | Hanna | WC30 | Disbursement failed | 0 |
| LN-000010 | Abebe | QA14 | Paid off (150.00 overpaid) | 0 |
| LN-000009 | Meron | QA14 | Active | 2,080.50 |
| LN-000008 | Selam | QA14 | Active | 4,063.25 |
| LN-000007 | Liya | QA14 | Written off | 0 |
| LN-000006 | Dawit | EQ90 | Active, 15 days late | 111,155.00 |
| LN-000005 | Yonas | WC30 | Active, 11 days late | 28,133.75 |
| LN-000004 | Tewodros | WC30 | Active | 72,909.88 |
| LN-000003, 2, 1 | Hanna, Dawit, Abebe | WC30 | Paid off | 0 |

### E. Maker and checker (the most important rule)

Use any change; a new provider is easy. Maker `credit`, checker `approver`.

| No. | Do | You must see | Result |
|---|---|---|---|
| E1 | `credit` → Providers → New provider, code `TEST01` | "Sent for approval". It is **not** in the list yet | |
| E2 | `credit` → Approvals → My requests | The request, Pending, with no Approve button. Withdraw is possible | |
| E3 | `admin` asks for something, then tries to approve it | Refused: nobody approves their own request, not even a Super Admin | |
| E4 | `finance` → Approvals → Waiting for me | The provider request is not there | |
| E5 | `approver` → Approvals → open it (for a change of a provider, product or loan, click its name too) | Rows with names and values a person can read. The link opens the right record | |
| E6 | Reject without a reason | Refused: a reason is needed | |
| E7 | Reject with a reason | `credit` gets a notification and sees the reason | |
| E8 | Ask again; `approver` approves | The provider is in the list | |
| E9 | `credit` asks to change the name. Then `credit` asks for a second, different change. `approver` approves both | The second is refused, fails, or warns that the record has changed. It never overwrites silently | |
| E10 | Withdraw a request before it is decided | Status Withdrawn; nothing changed | |
| E11 | Audit log | Request, decision and the applied change are all there with old and new values | |

### F. Lending setup

Maker `credit` (taxes: `admin`), checker `approver`.

| No. | Do | You must see | Result |
|---|---|---|---|
| F1 | New provider: code `ab`, colour `red`, account `12 34!` | Each wrong field is marked | |
| F2 | New provider without both account numbers; approve | It works (the old SME-L could not do this) | |
| F3 | Provider → New terms; approve | Version 1 is active; borrowers must accept it | |
| F4 | New product `TST1` for `TEST01`: 500–20,000, 30 days, 2% fee, 0.1% a day, **no** score limit | After approval: a **Draft**. Borrowers do not see it | |
| F5 | Product → What a loan would cost → 10,000 | Fee 200.00, tax on fee 30.00, interest 300.00, tax on interest 45.00, total **10,575.00** | |
| F6 | Quote WC30 1,000 · QA14 1,000 · EQ90 10,000 | **1,057.50** · **1,109.25** · **10,690.00** | |
| F7 | Quote 5 or 999999999 | "The amount is outside this product's limits" | |
| F8 | More installments than days; minimum above maximum | Refused, with the field marked | |
| F9 | Activate the product; approve | Active. Borrowers see it | |
| F10 | Change the fee to 3%; approve. Open a loan made before | The old loan keeps its own terms | |
| F11 | WC30 → Edit tiers: make two score bands overlap | Refused | |
| F12 | Product with "Limit by credit score" and no tiers → Activate | Refused: add tiers first | |
| F13 | Taxes (`admin`): rate 150, then `abc` | Refused both times | |
| F14 | Change VAT to 10%; approve; quote 1,000 on WC30. Then back to 15% | The quote changes; open loans keep 15% | |
| F15 | Document types: new provider document with an expiry date; approve | It can be chosen in the product's Documents section | |
| F16 | Products → Customer lists: new list from Template, with 2 good phones, 1 bad, 1 repeated | 2 on the list; the bad and the repeated row are reported | |
| F17 | Attach the list to `TST1`; approve. Borrower not on the list | Does not get the product | |
| F18 | Delete the list while the product uses it (`admin`) | Refused: a product uses it | |
| F19 | Credit scoring → Try it on a borrower: Abebe's phone | The points per field and the total | |
| F20 | Change a weight, score again **before** saving | Uses the numbers on screen. Nothing is saved until approved | |
| F21 | Borrower data → Upload a file with one wrong row | Accepted and rejected rows are counted, with the reason | |

### G. Borrower app

| No. | Do | You must see | Result |
|---|---|---|---|
| G1 | Open `/home` without signing in | Sent to `/connect` | |
| G2 | Sign in with a wrong phone (`0811`) | Refused | |
| G3 | Sign in with a new phone, for example `0912345678` | Home opens; two bank accounts under Me | |
| G4 | **Abebe** (0910000001) → Home | Working Capital up to **75,000**, Equipment up to **300,000**, Quick Advance up to **5,000**. WC30 card: borrow 1,000, repay **1,057.50** | |
| G5 | Abebe → WC30 → 10,000 | You repay **10,575.00**, one payment, date 30 days from today, what happens if late | |
| G6 | Apply without ticking the terms; without an account | The button says what is missing | |
| G7 | Amount 999, then 75,001 | Outside the range, refused | |
| G8 | Apply for 10,000 | "Check your loan", then "Your loan is on its way". Loan owed today: **10,230.00**. **Leave this loan open for part V** | |
| G9 | Abebe → WC30 again | "You already have an open Working Capital 30 loan…" | |
| G10 | **Hanna** → Equipment Loan | "Your credit score does not qualify…" | |
| G11 | Hanna → WC30 → 22,501, then 10,000 | First refused (limit 22,500), then paid out | |
| G12 | Hanna → pay 0.50, then 99,999 | Refused: minimum 1.00; most today is 10,230.00 | |
| G13 | Hanna → pay 1,000 | Receipt: fee 200, tax 30, loan 770. Now owed **9,230.00** | |
| G14 | Hanna → pay everything (9,230) | "Fully repaid" | |
| G15 | **Dawit** → Quick Advance | Cannot be taken alongside another loan | |
| G16 | **Selam** → Working Capital | The Quick Advance must be repaid first | |
| G17 | **Yonas** → Me → Documents | TIN "Not accepted", with the reason | |
| G18 | **Liya** → any product | A previous loan was not repaid; cannot borrow | |
| G19 | As Abebe, open the address of Hanna's loan | Not found | |
| G20 | Language አማርኛ | All texts in Amharic; dates in the Ethiopian calendar (like 21 ኅዳር 2019 ዓ.ም.) | |
| G21 | Me → Offers by SMS: off | Saved; used in part O | |
| G22 | Me → Sign out, then press Back | Not signed in any more | |

### H. Documents

| No. | Do | You must see | Result |
|---|---|---|---|
| H1 | `officer` → Documents | Meron's National ID, "replaces the approved one" | |
| H2 | Download it | It downloads; it does not open inside the page | |
| H3 | Reject without a reason, then with one | First refused, then rejected. The borrower sees the reason | |
| H4 | Borrower Yonas sends a 10-digit TIN; `officer` approves | Approved in the borrower app | |
| H5 | `officer` → Reviewed by: Providers' → Tewodros' proforma → Approve | Refused, or no button: only the provider's own staff review it (also for `admin`) | |
| H6 | `officer` → Applications → AP-000013 → try to approve | Not possible: "Equipment proforma invoice (waiting for review)" | |
| H7 | `admin` → Lending staff → `officer` → Provider: Addis SME Finance. `officer` signs in again, approves the proforma | Approved. **Keep this setting until part I is done** | |
| H8 | New borrower: upload a Word file; an `.exe` renamed to `.pdf`; a file over 5 MB; a name like `x.php.pdf` | All refused | |
| H9 | Upload a real PDF and a real JPG | Waiting for review | |
| H10 | Send the same file as two borrowers | The reviewer is told that another borrower sent it | |
| H11 | Approve a document that needs an expiry date, with a past date | Refused | |

### I. Applications

Tewodros' application **AP-000013** (Equipment, 120,000). `officer` still works for Addis SME Finance (H7).

| No. | Do | You must see | Result |
|---|---|---|---|
| I1 | Open it | Documents complete. Score today **70** (it was 92 when submitted), with the points per field | |
| I2 | The limit today | **77,424**: the score allows 150,000, less 72,576 already owed to this provider | |
| I3 | Approve 120,001, then 120,000 | Refused both times: more than requested; more than the limit today | |
| I4 | Approve 70,000 | Loan made for 70,000, three payments, paid out at once | |
| I5 | `credit` opens an application | Can read, no Approve or Reject button | |
| I6 | Abebe gives the trade licence and the proforma; the provider's staff approve them; Abebe applies for Equipment 20,000; `officer` rejects with a reason | The borrower sees the reason under Applications | |
| I7 | Apply again, then **Withdraw the application** as the borrower | Withdrawn; staff can no longer approve it | |
| I8 | Two staff open the same application; one rejects, the other approves | The second is refused: already decided | |
| I9 | Set `officer` back to "Platform (every provider)" | `officer` is signed out and sees both providers again | |

### J. Disbursements

| No. | Do | You must see | Result |
|---|---|---|---|
| J1 | Open the failed one (LN-000011) | The bank's reason; the borrower owes nothing; no money reserved | |
| J2 | `admin` → Settings → lending → Send disbursements to core banking: off. **`useradmin`** approves | Disbursements page: "Disbursements are paused" | |
| J3 | Hanna takes Quick Advance 1,000 | "Your loan is being sent". Loan: Awaiting disbursement; the money is reserved in Accounting | |
| J4 | `finance` → Run the queue | "Disbursements are paused; nothing was sent." | |
| J5 | Switch on again (`useradmin` approves), then run the queue or wait a minute | Paid out; loan Active | |
| J6 | Bank refuses, bank unclear | See part T: it needs the small fake bank | |

### K. Loans and repayments

Maker `officer` for repayments, `finance` for the rest. Checker `approver`.

| No. | Do | You must see | Result |
|---|---|---|---|
| K1 | LN-000005 → Record repayment 1,000, cash, today, `TELLER-001`; approve | Receipt RC-…; penalty paid first (1,000 of 1,475); the total goes down by 1,000 | |
| K2 | Another repayment with reference `teller-001` | Refused: already posted, it names the receipt | |
| K3 | Bank transfer with reference `ABC123` | Refused: needs FT + 5 digits + 5 letters or digits | |
| K4 | Amount 0, -5, 10.555, `abc` | Refused | |
| K5 | Date tomorrow | Refused | |
| K6 | LN-000004, date 8 days ago | Not allowed: this loan takes payments from 4 days ago (its last payment) | |
| K7 | LN-000004, 20,000, cash, **2 days ago** | Form shows owed on that day **72,742.94**. The checker sees the charges given back. After approval, owed today: about **52,864.24** | |
| K8 | Attach a PDF receipt | The checker can open it before deciding | |
| K9 | `finance` → the receipt of K1 → Reverse, with a reason; approve | Receipt Reversed; the loan owes the money again; a reversing journal | |
| K10 | Reverse the same receipt again | Refused, or no button | |
| K11 | LN-000010 → Refund 200, then 150 | 200 refused (more than held); 150 works; held becomes 0 | |
| K12 | LN-000012 → **Payout returned**, reference + reason; approve | Loan Reversed, owes nothing; 8,000 back in the fund. The button is not there on loans with repayments | |
| K13 | LN-000005 → Write off, reason; approve | Written off; outstanding 0. Yonas can no longer borrow | |
| K14 | Loan page → statement PDF, and a receipt PDF | Both open; an Amharic name prints correctly | |
| K15 | Repayments → Not booked | Empty here ("No wallet payment is waiting."): it needs the real wallet | |
| K16 | `npm run cli -- lending:ledger-verify` | All checks passed | |

### L. Borrowers (staff side)

| No. | Do | You must see | Result |
|---|---|---|---|
| L1 | Borrowers: search by name, phone, account; Non-performing only | Right results | |
| L2 | `admin` → Hanna → Block, without a reason, then with one | First refused, then blocked | |
| L3 | Hanna taps anything in the open app | Session ended; signing in again is refused | |
| L4 | Unblock | Hanna can sign in again | |
| L5 | `officer` looks for Block | No button | |
| L6 | `admin` → change the phone number of Selam to a free number; `approver` approves | Selam signs in with the new number and sees the same loans; the old one is under Earlier numbers | |
| L7 | Change it to Abebe's number | Refused: it belongs to another borrower | |
| L8 | `approver` limited to one provider (Lending staff): ask for another phone change | It is not in that inbox. Set `approver` back afterwards | |
| L9 | Change branch of Selam to HAW01; then "Use the one from core banking" | "set by staff", then "from core banking" again | |

### M. Accounting (`finance` asks, `approver` approves)

| No. | Do | You must see | Result |
|---|---|---|---|
| M1 | Capital → inject 50,000, reference `CAP-1`; approve | Fund cash +50,000; a Capital journal | |
| M2 | The same reference again | Refused: already posted | |
| M3 | Withdraw 99,999,999 | Refused: more than the funds not lent or reserved | |
| M4 | Remit tax 999,999, then 1,000 | First refused, then tax payable −1,000 | |
| M5 | Transfers: interest, fees, penalties, tax | The amounts collected and not transferred yet | |
| M6 | Record a transfer bigger than that | Refused: it says how much is left | |
| M7 | Record a smaller one; approve; then Reverse it; approve | Available goes down, then comes back | |
| M8 | From and to the same account; a date tomorrow | Refused | |
| M9 | Chart of accounts → open an account | Opening + lines = closing balance | |
| M10 | Journals | In every journal debit = credit | |
| M11 | Trial balance as of today, and as of a month ago | Total debit = total credit both times | |
| M12 | Run accruals now, twice | The second time changes nothing | |
| M13 | Verification, both providers | All checks passed | |
| M14 | Export Excel and CSV | Files open; totals equal the screen | |

### N. Reports

| No. | Do | You must see | Result |
|---|---|---|---|
| N1 | Open all nine tabs | No error, dates and totals make sense | |
| N2 | Portfolio: total outstanding | Equals the dashboard | |
| N3 | Aging & classification: add up all classes | Equals the active loans. Pass 0–29, Special mention 30–89, Substandard 90–179, Doubtful 180–359, Loss 360+ | |
| N4 | Collections for a period | Equals Repayments for the same period (without reversed) | |
| N5 | Income | Earned is at least what was collected for interest, fee, penalty | |
| N6 | Fund utilization | Cash equals Accounting for each provider | |
| N7 | NBE loan register | One row for each loan paid out in the period | |
| N8 | Each Export, Excel and CSV | Opens; same rows as the screen; Amharic is readable | |
| N9 | Audit log | Each export is recorded with your name | |
| N10 | From after To; a period of 10 years | Refused or empty, no crash | |

### O. SMS

Without an SMS provider, messages are logged as **Failed**: correct here. To see them sent, use part T.

| No. | Do | You must see | Result |
|---|---|---|---|
| O1 | SMS notifications | "No SMS gateway is configured". The first counter says "Sent (30 days)" | |
| O2 | Delivery log after a loan or repayment | The text, the phone, the status and why it failed | |
| O3 | `admin` → Messages → edit one, with `{wrong}` in it | Refused; it lists the placeholders you may use | |
| O4 | Change a wording; make a repayment | The new wording is in the log | |
| O5 | Switch a message off; make it happen | Logged as Skipped | |
| O6 | Settings → notifications → SMS language: am | Messages in Amharic with Ethiopian dates | |
| O7 | `admin` → Campaigns → New: an Offer to Every borrower, both languages → Show who would get it | The count, the number left out (G21), and an example | |
| O8 | Use `{account}` in the text; start day yesterday | Refused | |
| O9 | Send for approval. `admin` tries to approve; then `approver` | Refused for `admin`; then Sending | |
| O10 | Change the campaign after it was sent for approval | Not possible | |
| O11 | Pause, go on, cancel | Each works; nobody gets a message twice | |
| O12 | Time of day | Sends only from 08:00 to 19:00; otherwise it waits | |

### P. Staff of one provider, branch or district

`admin` → Lending staff. Every change signs that person out. Branches: Dawit and Tewodros HAW01, Hanna and Meron BHD01,
Abebe and Yonas ADD02, Selam and Liya ADD01. ADD01 and ADD02 are in the district Addis Ababa.

| No. | Do | You must see | Result |
|---|---|---|---|
| P1 | `officer` → Branches: HAW01 only | `officer` is signed out at once | |
| P2 | `officer`: Loans, Borrowers, Applications, Repayments, Documents, Reports, dashboard | Only Dawit's and Tewodros' records, everywhere. Fund and income figures are not shown | |
| P3 | `officer` opens the address of a loan of Yonas | Not found | |
| P4 | `officer` searches for Hanna (also Ctrl+K) | Nothing | |
| P5 | `officer` exports a report | Only HAW01 in the file | |
| P6 | `officer` asks for a repayment on Dawit's loan. A checker of BHD01 only | Does not see it. A checker of every branch does | |
| P7 | `officer` → district **Addis Ababa** | ADD01 and ADD02 borrowers, not HAW01 | |
| P8 | `finance` → Provider: Nile Microcredit | Only Nile's loans and accounting. An Addis SME Finance loan is not found | |
| P9 | `finance` confined to a branch opens Accounting | Refused: it covers every branch | |
| P10 | Try to confine `admin` | Refused: a Super Admin sees everything | |
| P11 | A confined person whose role has audit and users: open Audit log, create a user | Refused | |
| P12 | Set everybody back to Platform and Every branch | They see everything again | |

### Q. Settings

Fields with a shield need approval. **The checker of settings is `useradmin` (or another Super Admin), not `approver`.**

| No. | Do | You must see | Result |
|---|---|---|---|
| Q1 | Company name, address, logo (PNG under 200 KB) | On the next PDF | |
| Q2 | A logo over 200 KB, or a text file renamed to `.png` | Refused | |
| Q3 | platform: name and support phone | In the borrower app | |
| Q4 | lending: Accept new applications off; `useradmin` approves | The borrower reads that applications are paused; paying still works. Switch on again | |
| Q5 | lending: Maximum open loans = 1; approve | A borrower with one loan cannot take another. Set back to 3 | |
| Q6 | payments: A manual repayment needs a receipt, on; approve | Record repayment without a file is refused | |
| Q7 | payments: Largest manual repayment = 500; approve | 501 is refused. Set back to 0 | |
| Q8 | payments: How far back a payment may be dated = 0; approve | Yesterday is refused. Set back to 7 | |
| Q9 | A number outside the allowed range | Refused | |
| Q10 | Audit log | Old and new value of each change | |
| Q11 | The tabs, in English and in Amharic | Nine tabs, each with a proper name | |

### R. Administration

| No. | Do | You must see | Result |
|---|---|---|---|
| R1 | `useradmin` → New user with a weak password, then a good one | Refused, then created. First sign-in asks for a new password | |
| R2 | Same username or e-mail again | Refused | |
| R3 | Change a user's role | Goes to approval; `admin` approves; the person is signed out | |
| R4 | Delete a user; approve; restore | Cannot sign in, then can | |
| R5 | `useradmin` changes or resets `admin` | Refused: a higher account | |
| R6 | Reset your own password from Users | Not available for your own account | |
| R7 | Sign out everywhere (another user) | Their open browser is signed out | |
| R8 | Roles → new role with permissions you do not hold | Cannot be ticked | |
| R9 | New role; approve; give it to a user; delete the role | Delete refused while somebody has it | |
| R10 | Remove a permission from a role whose user is signed in; approve | The user is signed out; the right is gone | |
| R11 | Rename or delete a System role | Not possible | |
| R12 | Reference data → branches → add one under a region; deactivate it | In dropdowns, then gone; old records keep the code | |
| R13 | Delete an item and use its code again | Refused: codes are never reused | |
| R14 | Users → Import a CSV with one wrong row; Export | The wrong row is explained; the export opens | |
| R15 | Notifications: star, archive, delete, undo, search, shortcuts `j` `k` `?` | All work; the bell count is right | |
| R16 | `useradmin` → Compose an announcement to one role | Only that role gets it | |

### S. Audit and compliance (`auditor` or `admin`)

| No. | Do | You must see | Result |
|---|---|---|---|
| S11 | Audit log: filter by user, action, outcome, date | Right results | |
| S12 | Open a change | Old → new values; passwords and secrets hidden | |
| S13 | Filter Denied | Your refused tries from parts C, E and P | |
| S14 | Compliance → Audit integrity → Verify now | "Audit trail intact" | |
| S15 | In the **test** database: `UPDATE TOP (1) audit_logs SET outcome = 'X'` | "audit_logs is append-only (UPDATE rejected)" | |
| S16 | Policies | The same numbers as `backend/.env` | |
| S17 | Data retention → Dry run | Shows what would go; removes nothing | |
| S18 | Background jobs → run one | Runs; last run time changes | |

### T. Bank says no, bank is unclear, SMS is sent

Needs a small fake bank. Save as `C:\Temp\fake-bank.mjs` (outside the project) and run `node C:\Temp\fake-bank.mjs`:

```js
import http from 'node:http';
let mode = 'paid';
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const m = /^\/mode\/(paid|refused|unknown)$/.exec(req.url);
    if (m) { mode = m[1]; return res.end('mode ' + mode); }
    console.log(new Date().toLocaleTimeString(), req.url, body);
    const answer = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (req.url === '/sms') return answer(200, { ok: true });
    if (mode === 'paid') return answer(200, { status: 'SUCCESS', transactionId: 'FT26330' + Math.random().toString(36).slice(2, 7).toUpperCase() });
    if (mode === 'refused') return answer(422, { status: 'FAILED', message: 'Account is dormant' });
    return answer(200, { status: 'Error', status_code: 500, message: 'External API Call Failed' });
  });
}).listen(5099, () => console.log('fake bank on 5099'));
```

In `backend/.env`: `CBS_SIMULATE=false`, `CBS_DISBURSEMENT_URL=http://localhost:5099/pay`, `SMS_API_URL=http://localhost:5099/sms`.
Restart the backend. Use the demo borrowers (new ones get no account now). Hanna with Quick Advance 1,000 is easy; each one must be repaid before the next. Change the answer by opening
`http://localhost:5099/mode/paid`, `/mode/refused` or `/mode/unknown`. Put the settings back afterwards.

| No. | Do | You must see | Result |
|---|---|---|---|
| T1 | Mode paid, a borrower applies | Active; the bank's FT reference on the loan; the SMS in the fake bank window | |
| T2 | Mode refused, apply | "We could not send the money"; nothing owed; money free again | |
| T3 | Mode unknown, apply | Loan: Awaiting disbursement. Disbursement: **Outcome unknown**. Dashboard: needs attention. Not sent again by itself | |
| T4 | `finance` → Resolve → the money reached the borrower, **no** reference | Refused: the reference is needed | |
| T5 | With a reference and a note; `approver` approves | Loan Active, from today | |
| T6 | Mode unknown again, apply; Resolve → No money was sent; approve | Nothing owed; money free again | |
| T7 | Campaign (O7), between 08:00 and 19:00 | Each person gets one SMS; people who said no to offers get none | |

### U. Security by hand

The full list of 19 cases is in [security/uat-security.md](security/uat-security.md). The shortest ones:

| No. | Do | You must see | Result |
|---|---|---|---|
| U1 | F12 → Application: cookies, local storage | Cookies are HttpOnly; no token, no password | |
| U2 | F12 → Network: open any answer | No token; no password; no technical error text | |
| U3 | Type `<script>alert(1)</script>` in a name, a note, a search | Refused or shown as plain text; no pop-up | |
| U4 | Type `' OR '1'='1` in a search | No result, no error text | |
| U5 | Copy a POST as cURL, remove `x-csrf-token`, send | 403 | |
| U6 | Borrower signed in: open `/admin` in the same browser | Refused | |
| U7 | Change the amount in a borrower request (F12 → Edit and resend) | The server checks the limit again | |
| U8 | Double-click Apply and Pay very fast | One loan, one payment | |
| U9 | `POST http://localhost:3100/api/cron/tick` with a wrong `x-cron-secret` | 403 | |

### V. Time: due, late, non-performing

**Do this part last**, with `CBS_SIMULATE=true` again. Uses Abebe's loan of 10,000 from G8 (WC30). Put **D** = its due date (30 days after you made it). For each step: set
`BUSINESS_DATE_OVERRIDE=YYYY-MM-DD` in `backend/.env`, restart the backend, wait one minute. **Only go forward. Never on a shared database.**

| No. | Date | You must see on Abebe's loan | Result |
|---|---|---|---|
| V1 | D − 2 | "In 2 days" in the app. After 09:00, a reminder SMS in the delivery log with 10,575.00 | |
| V2 | D | Owed **10,575.00**, due today, not late | |
| V3 | D + 1 | 1 day late. Owed **10,747.50** (100 + 50 penalty + 22.50 tax) | |
| V4 | D + 2 | Owed **10,805.00** (50 + 7.50 more) | |
| V5 | D + 60 | Owed **14,140.00**. Borrower is NPL (Addis SME Finance: 60 days) | |
| V6 | D + 60, as Abebe | "One of your loans is seriously overdue"; cannot borrow | |
| V7 | D + 60 | Report Aging: in Special mention (30–89 days) | |
| V8 | Pay it all | Paid off; NPL is gone | |
| V9 | Trade licence of Tewodros (it expired) | Counts as missing; a new one must be sent | |
| V10 | `lending:ledger-verify` | All checks passed | |
| V11 | Empty `BUSINESS_DATE_OVERRIDE`, stop | This database is now "in the future": do not use it any more | |

### W. Close

| No. | Do | You must see | Result |
|---|---|---|---|
| W1 | `npm run cli -- lending:ledger-verify` | All checks passed | |
| W2 | `npm run cli -- audit:verify` | "The audit trail is intact." | |
| W3 | Both PowerShell windows | No red error you did not cause | |
| W4 | Put back `backend/.env` and `frontend/.env.local`; close `SEED_PASSWORD`'s window | `DATABASE_URL` is `SMEDB` again | |

---

## Part 5. What cannot be checked on this computer

| Topic | Where to check |
|---|---|
| Real super-app sign-in, PIN screen, wallet payment, "Not booked" payments | Bank test environment, with the super app and the gateway |
| Real core banking: accounts, names, branches, statements, payout answers | Bank test environment |
| Real SMS, with the sender name and Amharic letters | One real phone |
| HTTPS, `Secure` and `__Host-` cookies, HSTS | The staging server |
| `ALLOW_TEST_LOGIN` and `CBS_SIMULATE` ignored in production | The production build |
| Redis stopped (borrowers are told to try again), two servers at once | Staging |

---

## Part 6. Known problems (25 November 2026)

Not fixed. Do not report it again.

| No. | Problem | How to see it |
|---|---|---|
| 1 | The names and help texts of the lending settings are in English only (the tabs are translated) | Settings in Amharic |

Found while preparing this manual and fixed; check that they stay fixed: the link on an approval request (E5), staff scopes of
other people (C5), the SMS counter (O1), the names of the settings tabs (Q11), who approves a phone change (L6) and a setting (Q4).

---

## Part 7. Result

| Part | Passed | Failed (numbers) | Tester | Date |
|---|---|---|---|---|
| A–C Sign-in, frame, access | | | | |
| D–E Figures, maker–checker | | | | |
| F Setup | | | | |
| G–I Borrower, documents, applications | | | | |
| J–L Disbursements, loans, borrowers | | | | |
| M–N Accounting, reports | | | | |
| O SMS | | | | |
| P–Q Staff scope, settings | | | | |
| R–S Administration, audit | | | | |
| T–W Bank answers, security, time, close | | | | |
