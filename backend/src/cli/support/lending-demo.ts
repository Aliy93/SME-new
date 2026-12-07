import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dateFromDay, today, type Day } from '#modules/lending/domain/business-date.js';
import { centsToDecimal, formatMoney, type Cents } from '#modules/lending/domain/money.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { BORROWER_FILES, type BorrowerFiles } from '#modules/lending/kernel/application/ports/borrower-files.port.js';
import {
  DOCUMENT_NUMBERS,
  type DocumentNumbers,
} from '#modules/lending/kernel/application/ports/document-numbers.port.js';
import { AccountingUseCases, type LedgerCheck } from '#modules/lending/ledger/application/accounting.use-cases.js';
import { LedgerPosting } from '#modules/lending/ledger/application/ledger-posting.service.js';
import { LoanOrigination } from '#modules/lending/origination/application/loan-origination.service.js';
import { LoanBook } from '#modules/lending/servicing/application/loan-book.service.js';
import { owedOf } from '#modules/lending/servicing/domain/loan.js';

/**
 * Demo dataset: two providers, three products, a scoring model, borrowers with
 * provisioned data and documents in every review state, and loans in every
 * state. The catalogue rows are written directly; every money movement goes
 * through the real services on back-dated business days, so every figure
 * afterwards is what the platform would have produced. Everything is
 * namespaced (provider codes DEMO-*, phones 25191000xxxx) so a reset never
 * touches anything else.
 */

const SEED: LendingActor = { id: 'SEED', name: 'Demo seed', type: 'SYSTEM' };
const PHONE_PREFIX = '25191000';

export interface DemoResult {
  status: 'CREATED' | 'ALREADY_PRESENT' | 'RESET';
  removed: { providers: number; loans: number } | null;
  accrual: { processed: number; posted: number; failed: number; interest: string; penalty: string } | null;
  checks: LedgerCheck[];
  loansByStatus: Record<string, number>;
}

type Resolve = <T>(token: unknown) => T;

async function reset(prisma: PrismaService): Promise<{ providers: number; loans: number }> {
  const db = prisma.client;
  const providerIds = (
    await db.loanProvider.findMany({ where: { code: { startsWith: 'DEMO-' } }, select: { id: true } })
  ).map((p) => p.id);
  if (!providerIds.length) return { providers: 0, loans: 0 };
  const loanIds = (await db.loan.findMany({ where: { providerId: { in: providerIds } }, select: { id: true } })).map(
    (l) => l.id,
  );
  const journalIds = (
    await db.journalEntry.findMany({ where: { providerId: { in: providerIds } }, select: { id: true } })
  ).map((j) => j.id);
  const demoBorrower = { borrower: { phoneNumber: { startsWith: PHONE_PREFIX } } };

  await db.$transaction([
    db.repayment.deleteMany({ where: { loanId: { in: loanIds } } }),
    db.paymentIntent.deleteMany({ where: { loanId: { in: loanIds } } }),
    db.ledgerLine.deleteMany({ where: { journalId: { in: journalIds } } }),
    db.journalEntry.updateMany({ where: { providerId: { in: providerIds } }, data: { reversalOfId: null } }),
    db.journalEntry.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.disbursementAttempt.deleteMany({ where: { loanId: { in: loanIds } } }),
    db.loanInstallment.deleteMany({ where: { loanId: { in: loanIds } } }),
    db.loan.deleteMany({ where: { id: { in: loanIds } } }),
    db.applicationDocument.deleteMany({ where: { application: { providerId: { in: providerIds } } } }),
    db.loanApplication.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.borrowerDocument.deleteMany({ where: { OR: [demoBorrower, { providerId: { in: providerIds } }] } }),
    db.documentType.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.ledgerAccount.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.loanAmountTier.deleteMany({ where: { product: { providerId: { in: providerIds } } } }),
    db.loanProduct.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.scoringRule.deleteMany({ where: { parameter: { providerId: { in: providerIds } } } }),
    db.scoringParameter.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.borrowerDataRow.deleteMany({ where: { config: { providerId: { in: providerIds } } } }),
    db.dataUpload.deleteMany({ where: { config: { providerId: { in: providerIds } } } }),
    db.dataProvisioningConfig.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.termsAcceptance.deleteMany({ where: { terms: { providerId: { in: providerIds } } } }),
    db.termsVersion.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.pendingChange.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.lendingStaffScope.deleteMany({ where: { providerId: { in: providerIds } } }),
    db.loanProvider.deleteMany({ where: { id: { in: providerIds } } }),
    db.borrowerAccount.deleteMany({ where: demoBorrower }),
    db.borrowerPhone.deleteMany({ where: demoBorrower }),
    db.borrower.deleteMany({ where: { phoneNumber: { startsWith: PHONE_PREFIX } } }),
    db.taxRule.deleteMany({ where: { name: 'VAT (demo)' } }),
  ]);
  return { providers: providerIds.length, loans: loanIds.length };
}

export async function seedLendingDemo(
  get: Resolve,
  options: { reset: boolean; resetOnly: boolean },
): Promise<DemoResult> {
  const prisma = get<PrismaService>(PrismaService);
  const db = prisma.client;
  const ledger = get<LedgerPosting>(LedgerPosting);
  const accounting = get<AccountingUseCases>(AccountingUseCases);
  const origination = get<LoanOrigination>(LoanOrigination);
  const book = get<LoanBook>(LoanBook);
  const numbers = get<DocumentNumbers>(DOCUMENT_NUMBERS);
  const files = get<BorrowerFiles>(BORROWER_FILES);

  const result: DemoResult = { status: 'CREATED', removed: null, accrual: null, checks: [], loansByStatus: {} };
  if (options.reset || options.resetOnly) result.removed = await reset(prisma);
  if (options.resetOnly) return { ...result, status: 'RESET' };
  if (await db.loanProvider.findFirst({ where: { code: 'DEMO-ASF' }, select: { id: true } })) {
    return { ...result, status: 'ALREADY_PRESENT' };
  }

  const T = today();
  const penalty = (rules: object[]) => JSON.stringify(rules);

  // ── Providers and capital ─────────────────────────────────────────────────
  const asf = await db.loanProvider.create({
    data: {
      code: 'DEMO-ASF',
      name: 'Addis SME Finance',
      colorHex: '#E0A70B',
      icon: 'Landmark',
      displayOrder: 1,
      nplThresholdDays: 60,
      fundingAccountNo: '1000900100',
      collectionAccountNo: '1000900101',
    },
  });
  const nmc = await db.loanProvider.create({
    data: {
      code: 'DEMO-NMC',
      name: 'Nile Microcredit',
      colorHex: '#0E7C66',
      icon: 'PiggyBank',
      displayOrder: 2,
      nplThresholdDays: 30,
      fundingAccountNo: '1000900200',
      collectionAccountNo: '1000900201',
    },
  });
  for (const p of [asf, nmc]) await ledger.provisionChart(p.id);
  await accounting.postCapital(
    { providerId: asf.id, amount: 5_000_000_00, direction: 'INJECT', reference: 'DEMO-CAP-ASF-1', note: 'Opening capital' },
    SEED,
  );
  await accounting.postCapital(
    { providerId: nmc.id, amount: 1_500_000_00, direction: 'INJECT', reference: 'DEMO-CAP-NMC-1', note: 'Opening capital' },
    SEED,
  );

  // ── Tax ───────────────────────────────────────────────────────────────────
  await db.taxRule.create({
    data: {
      name: 'VAT (demo)',
      ratePercent: '15',
      appliesToFee: true,
      appliesToInterest: true,
      appliesToPenalty: true,
      status: 'ACTIVE',
    },
  });

  // ── Documents ─────────────────────────────────────────────────────────────
  // The bank's documents are shared with anything else on this database, so
  // they are found by name rather than created twice, and a reset leaves them.
  const bankDocument = async (name: string, kind: string, description: string) =>
    (await db.documentType.findFirst({ where: { scope: 'GLOBAL', name, deletedAt: null } })) ??
    db.documentType.create({ data: { scope: 'GLOBAL', name, kind, description, sortOrder: 0 } });
  const nationalId = await bankDocument('National ID', 'FILE', 'Both sides, as one photo or PDF.');
  const tin = await bankDocument('Tax identification number (TIN)', 'TEXT', 'The 10-digit TIN of your business.');
  const tradeLicence = await db.documentType.create({
    data: {
      scope: 'PRODUCT',
      providerId: asf.id,
      name: 'Trade licence',
      kind: 'FILE',
      requiresExpiry: true,
      description: "This year's renewed licence.",
    },
  });
  const proforma = await db.documentType.create({
    data: {
      scope: 'PRODUCT',
      providerId: asf.id,
      name: 'Equipment proforma invoice',
      kind: 'PDF',
      description: 'From the supplier, for the equipment you are buying.',
    },
  });

  // ── Products ──────────────────────────────────────────────────────────────
  const workingCapital = await db.loanProduct.create({
    data: {
      providerId: asf.id,
      code: 'WC30',
      name: 'Working Capital 30',
      description: 'Short-term stock and cash-flow finance, repaid in one payment after 30 days.',
      status: 'ACTIVE',
      minAmount: '1000.00',
      maxAmount: '100000.00',
      durationDays: 30,
      installmentCount: 1,
      serviceFeeType: 'PERCENT',
      serviceFeeValue: '2',
      interestType: 'PERCENT_DAILY',
      interestValue: '0.1',
      interestBasis: 'SIMPLE',
      penaltyRules: penalty([
        { fromDay: 1, toDay: 1, type: 'FIXED', value: '100', frequency: 'ONCE' },
        { fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '0.5', frequency: 'DAILY' },
      ]),
      allowConcurrentLoans: true,
      requiresScoring: true,
      cycleConfig: JSON.stringify({
        enabled: true,
        metric: 'PAID_OFF_LOANS',
        steps: [
          { minCount: 0, percent: 50 },
          { minCount: 1, percent: 75 },
          { minCount: 3, percent: 100 },
        ],
      }),
      // Scores below the first tier get nothing (SCORE_TOO_LOW). Not a tier of
      // ETB 0: tiers must be positive, so the console could not save the product's
      // tiers again with one.
      tiers: {
        create: [
          { minScore: 40, maxScore: 69, maxAmount: '30000.00' },
          { minScore: 70, maxScore: 100, maxAmount: '100000.00' },
        ],
      },
    },
  });
  const equipment = await db.loanProduct.create({
    data: {
      providerId: asf.id,
      code: 'EQ90',
      name: 'Equipment Loan 90',
      description: 'Machinery and equipment finance in three monthly installments. Reviewed by a loan officer.',
      status: 'ACTIVE',
      minAmount: '10000.00',
      maxAmount: '300000.00',
      durationDays: 90,
      installmentCount: 3,
      serviceFeeType: 'PERCENT',
      serviceFeeValue: '1.5',
      interestType: 'PERCENT_DAILY',
      interestValue: '0.05',
      interestBasis: 'SIMPLE',
      penaltyRules: penalty([{ fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '1', frequency: 'DAILY' }]),
      allowConcurrentLoans: true,
      requiresReview: true,
      requiresScoring: true,
      documentTypeIds: JSON.stringify([tradeLicence.id, proforma.id]),
      // Scores below the first tier get nothing (SCORE_TOO_LOW). Not a tier of
      // ETB 0: tiers must be positive, so the console could not save the product's
      // tiers again with one.
      tiers: {
        create: [
          { minScore: 60, maxScore: 79, maxAmount: '150000.00' },
          { minScore: 80, maxScore: 100, maxAmount: '300000.00' },
        ],
      },
    },
  });
  const quick = await db.loanProduct.create({
    data: {
      providerId: nmc.id,
      code: 'QA14',
      name: 'Quick Advance 14',
      description: 'A small advance for a fixed daily charge, repaid within two weeks.',
      status: 'ACTIVE',
      minAmount: '500.00',
      maxAmount: '5000.00',
      durationDays: 14,
      installmentCount: 1,
      serviceFeeType: 'FIXED',
      serviceFeeValue: '25',
      interestType: 'FIXED_DAILY',
      interestValue: '5',
      penaltyRules: penalty([{ fromDay: 1, toDay: 30, type: 'FIXED', value: '15', frequency: 'DAILY' }]),
      allowConcurrentLoans: false,
      requiresScoring: false,
    },
  });

  // ── Scoring and provisioned data ──────────────────────────────────────────
  const params = [
    {
      name: 'Monthly revenue',
      weight: 40,
      rules: [
        { field: 'Monthly revenue', operator: '>=', value: '150000', score: 40 },
        { field: 'Monthly revenue', operator: 'between', value: '60000,149999', score: 28 },
        { field: 'Monthly revenue', operator: 'between', value: '20000,59999', score: 15 },
      ],
    },
    {
      name: 'Years in business',
      weight: 30,
      rules: [
        { field: 'Years in business', operator: '>=', value: '5', score: 30 },
        { field: 'Years in business', operator: 'between', value: '2,4', score: 20 },
        { field: 'Years in business', operator: '<', value: '2', score: 8 },
      ],
    },
    // One field per parameter, as the scoring editor builds them.
    {
      name: 'Loans repaid on time or early',
      weight: 20,
      rules: [
        { field: 'onTimeLoans', operator: '>=', value: '2', score: 20 },
        { field: 'onTimeLoans', operator: '>=', value: '1', score: 15 },
      ],
    },
    {
      name: 'Loans received',
      weight: 10,
      rules: [{ field: 'disbursedLoans', operator: '==', value: '0', score: 10 }],
    },
  ];
  for (const [index, p] of params.entries()) {
    await db.scoringParameter.create({
      data: { providerId: asf.id, name: p.name, weight: p.weight, sortOrder: index, rules: { create: p.rules } },
    });
  }

  const config = await db.dataProvisioningConfig.create({
    data: {
      providerId: asf.id,
      name: 'Business profile',
      columns: JSON.stringify([
        { name: 'Phone', type: 'string', isIdentifier: true },
        { name: 'Business name', type: 'string', isIdentifier: false },
        { name: 'Sector', type: 'string', isIdentifier: false },
        { name: 'Monthly revenue', type: 'number', isIdentifier: false },
        { name: 'Years in business', type: 'number', isIdentifier: false },
      ]),
    },
  });
  const upload = await db.dataUpload.create({
    data: {
      configId: config.id,
      fileName: 'business-profiles-demo.xlsx',
      totalRows: 8,
      acceptedRows: 8,
      rejectedRows: 0,
      uploadedById: 'SEED',
      uploadedBy: 'Demo seed',
    },
  });

  const people = [
    ['Abebe Kebede', 'Kebede Trading', 'Retail', 180000, 7],
    ['Hanna Tesfaye', 'Hanna Bakery', 'Food', 95000, 4],
    ['Dawit Haile', 'Haile Metal Works', 'Manufacturing', 240000, 9],
    ['Selam Girma', 'Selam Salon', 'Services', 42000, 3],
    ['Yonas Alemu', 'Alemu Logistics', 'Transport', 130000, 2],
    ['Meron Bekele', 'Meron Fashion', 'Retail', 70000, 6],
    ['Tewodros Assefa', 'Assefa Farm Supply', 'Agriculture', 210000, 11],
    ['Liya Solomon', 'Liya Coffee', 'Food', 25000, 1],
  ] as const;

  const borrowers: Array<{ id: string; phoneNumber: string }> = [];
  for (const [i, [name, business, sector, revenue, years]] of people.entries()) {
    const phone = `${PHONE_PREFIX}${String(i + 1).padStart(4, '0')}`;
    const borrower = await db.borrower.create({
      data: {
        phoneNumber: phone,
        fullName: name,
        accounts: {
          create: [
            { accountNumber: `1000${phone.slice(-8)}`, accountName: `${name} — savings (demo)`, source: 'SIMULATED' },
          ],
        },
        // Sign-in resolves a borrower through their numbers, so the first one
        // is on record from the start, exactly as registration would write it.
        phones: { create: [{ phoneNumber: phone, isCurrent: true, linkedBy: 'REGISTRATION' }] },
      },
      select: { id: true, phoneNumber: true },
    });
    await db.borrowerDataRow.create({
      data: {
        configId: config.id,
        uploadId: upload.id,
        borrowerKey: phone,
        data: JSON.stringify({
          Phone: phone,
          'Business name': business,
          Sector: sector,
          'Monthly revenue': revenue,
          'Years in business': years,
        }),
      },
    });
    borrowers.push(borrower);
  }
  const borrowerAt = (index: number) => {
    const borrower = borrowers[index];
    if (!borrower) throw new Error(`No demo borrower ${index}.`);
    return borrower;
  };

  await db.termsVersion.create({
    data: {
      providerId: asf.id,
      version: 1,
      isActive: true,
      content:
        'By accepting this loan you agree to repay the principal, the service fee, daily interest and any applicable tax by the due dates shown. Late installments attract penalties as described in the product terms. Addis SME Finance may share repayment information with credit bureaus.',
    },
  });

  // ── Borrower documents, in every review state ─────────────────────────────
  // A placeholder PDF: enough for the upload checks and the reviewer's download.
  const placeholder = new TextEncoder().encode('%PDF-1.4\n% SME Lending demo document\n%%EOF\n');
  async function giveDocument(
    borrowerIndex: number,
    type: { id: string; kind: string; providerId: string | null },
    status: 'APPROVED' | 'PENDING' | 'REJECTED',
    extra: { version?: number; value?: string; expiresOn?: Day; note?: string } = {},
  ) {
    const borrower = borrowerAt(borrowerIndex);
    const file = type.kind === 'TEXT' ? null : await files.store(placeholder, 'PDF', 'scan-demo.pdf');
    await db.borrowerDocument.create({
      data: {
        borrowerId: borrower.id,
        documentTypeId: type.id,
        providerId: type.providerId,
        version: extra.version ?? 1,
        status,
        fileName: file?.fileName ?? null,
        mimeType: file?.mimeType ?? null,
        sizeBytes: file?.sizeBytes ?? null,
        sha256: file?.sha256 ?? null,
        storageName: file?.storageName ?? null,
        value: type.kind === 'TEXT' ? (extra.value ?? `00${borrower.phoneNumber.slice(-8)}`) : null,
        expiresOn: extra.expiresOn === undefined ? null : dateFromDay(extra.expiresOn),
        ...(status === 'PENDING'
          ? {}
          : { reviewedById: 'SEED', reviewedByName: 'Demo seed', reviewedAt: new Date(), reviewNote: extra.note ?? null }),
      },
    });
  }
  // Everyone but the newest borrower (index 7) has the bank's documents approved.
  for (const index of [0, 1, 2, 3, 4, 5, 6]) {
    await giveDocument(index, nationalId, 'APPROVED');
    if (index !== 4) await giveDocument(index, tin, 'APPROVED');
  }
  // A TIN that was not accepted: borrower 4 must send it again before any loan.
  await giveDocument(4, tin, 'REJECTED', {
    value: '123',
    note: 'A TIN has 10 digits. Please check it against your licence (demo).',
  });
  // A replacement waiting for review: borrower 5 keeps borrowing on version 1 meanwhile.
  await giveDocument(5, nationalId, 'PENDING', { version: 2 });
  // The equipment applicant: licence approved but expiring soon, proforma waiting for the provider.
  await giveDocument(6, tradeLicence, 'APPROVED', { expiresOn: T + 10 });
  await giveDocument(6, proforma, 'PENDING');

  // ── Loans, built through the services on past business days ───────────────
  async function originate(
    borrowerIndex: number,
    product: { id: string; providerId: string },
    amount: Cents,
    disbursedOn: Day,
    outcome: 'SUCCEED' | 'FAIL' | 'PENDING' = 'SUCCEED',
  ): Promise<string> {
    const borrower = borrowerAt(borrowerIndex);
    const application = await db.loanApplication.create({
      data: {
        applicationNo: await numbers.next('application'),
        borrowerId: borrower.id,
        providerId: product.providerId,
        productId: product.id,
        requestedAmount: centsToDecimal(amount),
        disbursementAccount: `1000${borrower.phoneNumber.slice(-8)}`,
        score: 75,
        eligibleAmount: centsToDecimal(amount),
        createdAt: new Date((disbursedOn - 0.2) * 86_400_000),
      },
      select: { id: true },
    });
    const { loan, attempt } = await origination.createFromApplication(application.id, amount, SEED);
    if (outcome === 'PENDING') return loan.id;
    if (outcome === 'FAIL') {
      await origination.fail(attempt.id, { httpStatus: 422, errorMessage: 'Account is dormant (demo).' }, SEED);
      return loan.id;
    }
    await origination.confirm(attempt.id, { reference: `DEMO-CBS-${loan.loanNumber}`, httpStatus: 200 }, SEED, disbursedOn);
    return loan.id;
  }

  const repay = (loanId: string, amount: Cents, day: Day, channel: 'MANUAL' | 'TEST' = 'TEST') =>
    book.repay({ loanId, amount, channel, valueDay: day, actor: SEED, externalReference: `DEMO-${loanId.slice(-6)}-${day}` });
  const payoff = async (loanId: string, day: Day): Promise<Cents> => {
    await book.accrue(loanId, day, SEED);
    return owedOf(await book.find(loanId));
  };

  // 1. Repaid early, in full.
  const l1 = await originate(0, workingCapital, 40_000_00, T - 70);
  await repay(l1, await payoff(l1, T - 52), T - 52);

  // 2. Repaid on the due date, in two parts.
  const l2 = await originate(2, workingCapital, 60_000_00, T - 65);
  await repay(l2, 20_000_00, T - 50);
  await repay(l2, await payoff(l2, T - 35), T - 35);

  // 3. Paid late with penalties, then settled.
  const l3 = await originate(1, workingCapital, 15_000_00, T - 55);
  await repay(l3, await payoff(l3, T - 18), T - 18);

  // 4. Active, current, partly repaid.
  const l4 = await originate(6, workingCapital, 80_000_00, T - 12);
  await repay(l4, 10_000_00, T - 4, 'MANUAL');

  // 5. Active and overdue (arrears, penalties accruing).
  await originate(4, workingCapital, 25_000_00, T - 41);

  // 6. Installment loan: first installment paid, second overdue.
  const l6 = await originate(2, equipment, 150_000_00, T - 75);
  const owedAtFirst = await payoff(l6, T - 44);
  const l6loan = await book.find(l6);
  const firstInstallment = l6loan.installments.find((i) => i.number === 1);
  if (!firstInstallment) throw new Error('The demo installment loan has no first installment.');
  await repay(l6, owedAtFirst - l6loan.principalOutstanding + firstInstallment.principalDue, T - 44, 'MANUAL');

  // 7. Quick advance, deeply overdue, borrower becomes NPL, then written off.
  const l7 = await originate(7, quick, 3_000_00, T - 80);
  await book.accrue(l7, T - 1, SEED);
  await book.refreshNplFlags();
  await book.writeOff(l7, 'Borrower unreachable for 60 days (demo)', SEED);

  // 8. Quick advance, active, current.
  await originate(3, quick, 4_000_00, T - 6);

  // 9. A repayment posted in error and reversed.
  const l9 = await originate(5, quick, 2_000_00, T - 9);
  const wrong = await repay(l9, 500_00, T - 3, 'MANUAL');
  await book.reverseRepayment(wrong.repayment.id, 'Posted to the wrong loan (demo)', SEED);

  // 10. Overpayment held as a credit.
  const l10 = await originate(0, quick, 1_000_00, T - 8);
  await repay(l10, (await payoff(l10, T - 2)) + 150_00, T - 2);

  // 11. A disbursement core banking refused, and one still waiting.
  await originate(1, workingCapital, 5_000_00, T - 3, 'FAIL');
  await originate(2, workingCapital, 8_000_00, T - 1, 'PENDING');

  // A reviewed application waiting for a loan officer.
  await db.loanApplication.create({
    data: {
      applicationNo: await numbers.next('application'),
      borrowerId: borrowerAt(6).id,
      providerId: asf.id,
      productId: equipment.id,
      requestedAmount: '120000.00',
      disbursementAccount: `1000${borrowerAt(6).phoneNumber.slice(-8)}`,
      score: 92,
      eligibleAmount: '300000.00',
    },
  });

  // ── Bring every book up to today and prove it balances ────────────────────
  const batch = await book.accrueAll({ toDay: T });
  result.accrual = {
    processed: batch.processed,
    posted: batch.posted,
    failed: batch.failed,
    interest: formatMoney(batch.interest),
    penalty: formatMoney(batch.penalty),
  };
  result.checks = [...(await accounting.verify(null, asf.id)), ...(await accounting.verify(null, nmc.id))];
  const counts = await db.loan.groupBy({
    by: ['status'],
    _count: { _all: true },
    where: { providerId: { in: [asf.id, nmc.id] } },
  });
  result.loansByStatus = Object.fromEntries(counts.map((c) => [c.status, c._count._all]));
  return result;
}
