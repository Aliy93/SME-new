import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  DOCUMENT_SOURCES,
  type DocumentField,
  type DocumentModel,
  type DocumentSource,
  type DocumentSourceRegistry,
} from '#core/application/ports/document.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import { toLocalPhone } from '#modules/lending/domain/format.js';
import { centsToNumber, type Cents } from '#modules/lending/domain/money.js';
import { parseTerms } from '#modules/lending/domain/terms.js';
import type { LoanRecord } from '../domain/loan.js';
import type { LoanView } from '../domain/loan-view.js';
import type { RepaymentRecord } from './ports/repayment.repository.js';
import { SERVICING_QUERIES, type LoanContext, type ServicingQueries } from './ports/servicing-queries.port.js';
import { ServicingUseCases } from './servicing.use-cases.js';

/** Document money is in currency units; the loan book keeps minor units. */
const money = (cents: Cents): number => centsToNumber(cents);

const CHANNELS: Record<string, string> = { SUPERAPP: 'Wallet', MANUAL: 'Recorded by staff', TEST: 'Test' };

/** "PENDING_DISBURSEMENT" → "Pending disbursement". */
export function statusText(status: string): string {
  const words = status.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const borrowerName = (b: LoanContext['borrower']): string => b.fullName ?? toLocalPhone(b.phoneNumber);

/**
 * A loan statement: who and what, today's balance, what to pay next, the
 * schedule and every repayment. Built from the same view the screens show.
 */
export function loanStatementModel(view: LoanView, context: LoanContext): DocumentModel {
  const owed = view.outstanding;
  const next = view.nextInstallment;
  const posted = context.repayments.filter((r) => r.status === 'POSTED');
  const summary: DocumentField[] = [
    { label: 'Borrower', value: borrowerName(context.borrower) },
    { label: 'Phone', value: toLocalPhone(context.borrower.phoneNumber) },
    { label: 'Lender', value: view.providerName },
    { label: 'Product', value: view.productName },
    { label: 'Status', value: statusText(view.status) },
    { label: 'Position on', value: view.asOf, format: 'date' },
    { label: 'Amount borrowed', value: money(view.principal), format: 'money' },
    { label: 'Paid to account', value: view.disbursementAccount },
    { label: 'Disbursed', value: view.disbursementDate, format: 'date' },
    { label: 'Last day', value: view.maturityDate, format: 'date' },
    { label: 'Application', value: context.application.applicationNo },
    { label: 'Days past due', value: view.daysPastDue, format: 'number' },
  ];
  return {
    title: 'Loan statement',
    number: view.loanNumber,
    filename: `loan-statement-${view.loanNumber}`,
    currency: view.currency,
    fields: summary,
    sections: [
      {
        kind: 'table',
        title: 'Balance',
        columns: [
          { key: 'item', label: 'Owed for', weight: 3 },
          { key: 'amount', label: 'Amount', align: 'end', format: 'money', weight: 2 },
        ],
        rows: [
          { item: 'Principal', amount: money(owed.principal) },
          { item: 'Interest', amount: money(owed.interest) },
          { item: 'Fees', amount: money(owed.fee) },
          { item: 'Penalties', amount: money(owed.penalty) },
          { item: 'Tax', amount: money(owed.tax) },
        ],
        totals: [
          { label: 'Total owed', value: money(owed.total), emphasis: true },
          ...(view.credit > 0 ? [{ label: 'Credit held', value: money(view.credit) }] : []),
        ],
      },
      ...(next
        ? [
            {
              kind: 'fields' as const,
              title: 'Next payment',
              fields: [
                { label: 'Installment', value: next.number, format: 'number' as const },
                { label: 'Due on', value: next.dueDate, format: 'date' as const },
                { label: 'To pay by then', value: money(next.amount), format: 'money' as const },
                { label: 'If paid today', value: money(next.payToday), format: 'money' as const },
                ...(view.overduePrincipal > 0
                  ? [{ label: 'Overdue principal', value: money(view.overduePrincipal), format: 'money' as const }]
                  : []),
              ],
            },
          ]
        : []),
      {
        kind: 'table',
        title: 'Repayment schedule',
        columns: [
          { key: 'number', label: '#', weight: 0.5 },
          { key: 'due', label: 'Due', format: 'date', weight: 1.5 },
          { key: 'principalDue', label: 'Principal due', align: 'end', format: 'money', weight: 2 },
          { key: 'principalPaid', label: 'Principal paid', align: 'end', format: 'money', weight: 2 },
          { key: 'status', label: 'Status', weight: 1.5 },
        ],
        rows: view.installments.map((i) => ({
          number: i.number,
          due: i.dueDate,
          principalDue: money(i.principalDue),
          principalPaid: money(i.principalPaid),
          status: statusText(i.status),
        })),
        emptyText: 'The schedule starts when the loan is disbursed.',
      },
      {
        kind: 'table',
        title: 'Repayments',
        columns: [
          { key: 'receipt', label: 'Receipt', weight: 2 },
          { key: 'date', label: 'Value date', format: 'date', weight: 1.5 },
          { key: 'channel', label: 'Channel', weight: 1.5 },
          { key: 'amount', label: 'Amount', align: 'end', format: 'money', weight: 1.5 },
          { key: 'status', label: 'Status', weight: 1.2 },
        ],
        rows: context.repayments.map((r) => ({
          receipt: r.receiptNo,
          date: dayToIso(r.valueDay),
          channel: CHANNELS[r.channel] ?? r.channel,
          amount: money(r.amount),
          status: statusText(r.status),
        })),
        totals: posted.length
          ? [{ label: 'Total repaid', value: money(posted.reduce((sum, r) => sum + r.amount, 0)), emphasis: true }]
          : undefined,
        emptyText: 'No repayments yet.',
      },
    ],
  };
}

/** A repayment receipt: the payment, the loan it went to, and where every part of it went. */
export function repaymentReceiptModel(
  repayment: RepaymentRecord,
  loan: Pick<LoanRecord, 'loanNumber'>,
  context: Pick<LoanContext, 'borrower' | 'productName' | 'providerName'>,
  currency?: string,
): DocumentModel {
  const a = repayment.allocation;
  const reversed = repayment.status !== 'POSTED';
  return {
    title: 'Repayment receipt',
    number: repayment.receiptNo,
    filename: `receipt-${repayment.receiptNo}`,
    currency,
    fields: [
      { label: 'Amount', value: money(repayment.amount), format: 'money' },
      { label: 'Received', value: repayment.receivedAt.toISOString(), format: 'datetime' },
      { label: 'Value date', value: dayToIso(repayment.valueDay), format: 'date' },
      { label: 'Channel', value: CHANNELS[repayment.channel] ?? repayment.channel },
      { label: 'Reference', value: repayment.externalReference },
      { label: 'Status', value: statusText(repayment.status) },
      { label: 'Loan', value: loan.loanNumber },
      { label: 'Borrower', value: borrowerName(context.borrower) },
      { label: 'Lender', value: context.providerName },
      { label: 'Product', value: context.productName },
      ...(reversed && repayment.reversedAt
        ? [{ label: 'Reversed', value: repayment.reversedAt.toISOString(), format: 'datetime' as const }]
        : []),
    ],
    sections: [
      {
        kind: 'table',
        title: 'How the payment was applied',
        columns: [
          { key: 'part', label: 'Paid towards', weight: 3 },
          { key: 'amount', label: 'Amount', align: 'end', format: 'money', weight: 2 },
        ],
        // In the order the payment is applied: charges first, then principal.
        rows: [
          { part: 'Penalties', amount: money(a.penalty) },
          { part: 'Fees', amount: money(a.fee) },
          { part: 'Interest', amount: money(a.interest) },
          { part: 'Tax', amount: money(a.tax) },
          { part: 'Principal', amount: money(a.principal) },
          ...(a.excess > 0 ? [{ part: 'Held as credit on the loan', amount: money(a.excess) }] : []),
        ],
        totals: [{ label: 'Total', value: money(repayment.amount), emphasis: true }],
      },
      ...(reversed && repayment.reversalReason
        ? [{ kind: 'text' as const, title: 'Reversal', text: repayment.reversalReason }]
        : []),
    ],
  };
}

/** "lending-loans": GET /documents/lending-loans/{loanId}/pdf. Provider staff: their provider's loans only. */
@Injectable()
export class LoanStatementSource implements DocumentSource, OnModuleInit {
  readonly key = 'lending-loans';
  readonly permissions = [lp('loans', 'read')] as const;

  constructor(
    @Inject(DOCUMENT_SOURCES) private readonly registry: DocumentSourceRegistry,
    private readonly servicing: ServicingUseCases,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async build(principal: Principal, id: string): Promise<DocumentModel> {
    const { view, context } = await this.servicing.loan(principal, id);
    return loanStatementModel(view, context);
  }
}

/** "lending-repayments": GET /documents/lending-repayments/{repaymentId}/pdf. */
@Injectable()
export class RepaymentReceiptSource implements DocumentSource, OnModuleInit {
  readonly key = 'lending-repayments';
  readonly permissions = [lp('repayments', 'read')] as const;

  constructor(
    @Inject(DOCUMENT_SOURCES) private readonly registry: DocumentSourceRegistry,
    @Inject(SERVICING_QUERIES) private readonly queries: ServicingQueries,
    private readonly servicing: ServicingUseCases,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async build(principal: Principal, id: string): Promise<DocumentModel> {
    const { repayment, loan } = await this.servicing.repaymentFor(principal, id);
    const context = await this.queries.loanContext(loan);
    let currency: string | undefined;
    try {
      currency = parseTerms(loan.terms).currency;
    } catch {
      currency = undefined; // the product currency from Settings
    }
    return repaymentReceiptModel(repayment, loan, context, currency);
  }
}
