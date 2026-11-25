import type { DocumentSection } from '#core/application/ports/document.port.js';
import { openLoan } from '#modules/lending/domain/engine.js';
import { compileTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { balancesOf, type LoanRecord } from '../domain/loan.js';
import { buildLoanView } from '../domain/loan-view.js';
import { loanStatementModel, repaymentReceiptModel, statusText } from './loan-documents.source.js';
import type { RepaymentRecord } from './ports/repayment.repository.js';
import type { LoanContext } from './ports/servicing-queries.port.js';

const D0 = 20_000;
const TERMS: LoanTerms = {
  version: 1,
  currency: 'ETB',
  productCode: 'QA30',
  productName: 'Quick Advance 30',
  principal: '6000.00',
  durationDays: 60,
  installmentCount: 2,
  serviceFee: { type: 'FIXED', value: '25' },
  interest: { type: 'FIXED_DAILY', value: '5', basis: 'SIMPLE', afterMaturity: false },
  penaltyRules: [],
  taxes: [],
};

function loan(): LoanRecord {
  const { state } = openLoan(compileTerms(TERMS), D0);
  const { status, accruedThrough, ...balances } = balancesOf(state);
  return {
    ...balances,
    id: 'loan-1',
    loanNumber: 'LN-000184',
    applicationId: 'app-1',
    borrowerId: 'b-1',
    providerId: 'p-1',
    productId: 'pr-1',
    status,
    principalAmount: state.principal,
    terms: JSON.stringify(TERMS),
    disbursementAccount: '1000234567890',
    disbursementDay: state.disbursementDay,
    maturityDay: state.maturityDay,
    accruedThrough,
    score: null,
    repaymentBehavior: null,
    closedAt: null,
    createdAt: new Date(0),
    installments: state.installments.map((i) => ({ ...i, id: `i-${i.number}`, settledAt: null })),
  };
}

function repayment(overrides: Partial<RepaymentRecord> = {}): RepaymentRecord {
  return {
    id: 'r-1',
    receiptNo: 'RCP-000042',
    loanId: 'loan-1',
    amount: 50_000,
    valueDay: D0 + 3,
    receivedAt: new Date('2026-11-24T09:30:00Z'),
    channel: 'SUPERAPP',
    paymentIntentId: 'pi-1',
    externalReference: 'FT26328XYZ',
    paymentSource: null,
    note: null,
    giveBack: null,
    giveBackJournalId: null,
    allocation: {
      amount: 50_000,
      penalty: 0,
      fee: 2_500,
      interest: 1_500,
      tax: 0,
      principal: 46_000,
      excess: 0,
      installments: [{ number: 1, principal: 46_000, penalty: 0 }],
    },
    journalId: 'j-1',
    status: 'POSTED',
    reversedAt: null,
    reversalReason: null,
    ...overrides,
  };
}

const context = (repayments: RepaymentRecord[]): LoanContext => ({
  productName: 'Quick Advance 30',
  providerName: 'Nile Microcredit',
  borrower: { id: 'b-1', fullName: 'አበበ ከበደ', phoneNumber: '251911223344', isNpl: false, branchCode: 'ADD01' },
  application: { id: 'app-1', applicationNo: 'APP-000077' },
  repayments,
  disbursements: [],
  journals: [],
});

const table = (sections: DocumentSection[], title: string) => {
  const section = sections.find((s) => s.title === title);
  if (section?.kind !== 'table') throw new Error(`No table "${title}"`);
  return section;
};

describe('loan statement', () => {
  const record = loan();
  const view = buildLoanView(record, { productName: 'Quick Advance 30', providerName: 'Nile Microcredit' }, D0 + 5);
  const reversed = repayment({ id: 'r-2', receiptNo: 'RCP-000043', amount: 10_000, status: 'REVERSED' });
  const model = loanStatementModel(view, context([repayment(), reversed]));

  it('names the loan and the borrower, in the loan currency', () => {
    expect(model).toMatchObject({ title: 'Loan statement', number: 'LN-000184', currency: 'ETB' });
    expect(model.filename).toBe('loan-statement-LN-000184');
    expect(model.fields).toEqual(
      expect.arrayContaining([
        { label: 'Borrower', value: 'አበበ ከበደ' },
        { label: 'Phone', value: '0911223344' },
      ]),
    );
  });

  it('prints money in currency units (the book keeps minor units)', () => {
    const balance = table(model.sections, 'Balance');
    expect(balance.rows[0]).toEqual({ item: 'Principal', amount: 6000 });
    expect(balance.totals?.[0]).toMatchObject({ label: 'Total owed', value: view.outstanding.total / 100 });
  });

  it('says what to pay next, by the due date and today', () => {
    const next = model.sections.find((s) => s.title === 'Next payment');
    expect(next?.kind).toBe('fields');
    const labels = next?.kind === 'fields' ? next.fields.map((f) => f.label) : [];
    expect(labels).toEqual(['Installment', 'Due on', 'To pay by then', 'If paid today']);
  });

  it('lists every installment and repayment, and totals only what still counts', () => {
    expect(table(model.sections, 'Repayment schedule').rows).toHaveLength(2);
    const repayments = table(model.sections, 'Repayments');
    expect(repayments.rows.map((r) => r.status)).toEqual(['Posted', 'Reversed']);
    expect(repayments.rows[0]).toMatchObject({ channel: 'Wallet', amount: 500 });
    expect(repayments.totals?.[0]).toMatchObject({ label: 'Total repaid', value: 500 });
  });
});

describe('repayment receipt', () => {
  const header = { loanNumber: 'LN-000184' };

  it('shows where every part of the payment went, charges first', () => {
    const model = repaymentReceiptModel(repayment(), header, context([]), 'ETB');
    expect(model).toMatchObject({ title: 'Repayment receipt', number: 'RCP-000042', currency: 'ETB' });
    const applied = table(model.sections, 'How the payment was applied');
    expect(applied.rows.map((r) => r.part)).toEqual(['Penalties', 'Fees', 'Interest', 'Tax', 'Principal']);
    expect(applied.rows.find((r) => r.part === 'Principal')?.amount).toBe(460);
    expect(applied.totals?.[0]).toMatchObject({ label: 'Total', value: 500 });
  });

  it('adds the credit held when the payment was more than was owed', () => {
    const overpaid = repayment({
      amount: 60_000,
      allocation: { ...repayment().allocation, amount: 60_000, excess: 10_000 },
    });
    const rows = table(repaymentReceiptModel(overpaid, header, context([])).sections, 'How the payment was applied').rows;
    expect(rows.at(-1)).toEqual({ part: 'Held as credit on the loan', amount: 100 });
  });

  it('records a reversal and why', () => {
    const model = repaymentReceiptModel(
      repayment({ status: 'REVERSED', reversedAt: new Date('2026-11-25T08:00:00Z'), reversalReason: 'Paid twice.' }),
      header,
      context([]),
    );
    expect(model.fields?.find((f) => f.label === 'Status')?.value).toBe('Reversed');
    expect(model.sections.at(-1)).toEqual({ kind: 'text', title: 'Reversal', text: 'Paid twice.' });
  });
});

describe('statusText', () => {
  it('turns a status code into words', () => {
    expect(statusText('PENDING_DISBURSEMENT')).toBe('Pending disbursement');
    expect(statusText('ACTIVE')).toBe('Active');
  });
});
