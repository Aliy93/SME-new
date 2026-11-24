import { z } from 'zod';
import { apiSchema, isoDateTime } from '#core/presentation/openapi/api-schema.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import type { RepaymentRecord } from '../application/ports/repayment.repository.js';
import type { LoanView } from '../domain/loan-view.js';

/** Loan and repayment shapes (money in minor units). */

const Money = z.int();

export const LoanViewSchema = z.object({
  id: z.string(),
  loanNumber: z.string(),
  status: z.string(),
  productName: z.string(),
  providerName: z.string(),
  currency: z.string(),
  principal: Money,
  disbursementAccount: z.string(),
  disbursementDate: z.string().nullable(),
  maturityDate: z.string().nullable(),
  asOf: z.string(),
  accruedThrough: z.string().nullable(),
  outstanding: z.object({
    principal: Money,
    interest: Money,
    fee: Money,
    penalty: Money,
    tax: Money,
    total: Money,
  }),
  credit: Money,
  lifetime: z.object({
    interestAccrued: Money,
    feeCharged: Money,
    penaltyAccrued: Money,
    taxAccrued: Money,
    principalPaid: Money,
    interestPaid: Money,
    feePaid: Money,
    penaltyPaid: Money,
    taxPaid: Money,
    writtenOff: Money,
  }),
  daysPastDue: z.int(),
  overduePrincipal: Money,
  amountDueNow: Money,
  nextInstallment: z
    .object({
      number: z.int(),
      dueDate: z.string(),
      /** Everything to pay by the due date, charges included. */
      amount: Money,
      /** The same, paid today (less interest has built up). */
      payToday: Money,
      /** This installment's unpaid principal alone. */
      principal: Money,
      /** Unpaid principal of every installment due by then, overdue ones included. */
      principalDueBy: Money,
      /** Charges accrued to the due date. */
      charges: Money,
    })
    .nullable(),
  installments: z.array(
    z.object({
      number: z.int(),
      dueDate: z.string(),
      principalDue: Money,
      principalPaid: Money,
      penaltyAccrued: Money,
      penaltyPaid: Money,
      status: z.string(),
    }),
  ),
  terms: z.record(z.string(), z.unknown()),
  repaymentBehavior: z.string().nullable(),
  createdAt: isoDateTime(),
  closedAt: isoDateTime().nullable(),
});

export const loanViewDto = (v: LoanView): z.infer<typeof LoanViewSchema> => ({
  ...v,
  terms: { ...v.terms },
});

export const RepaymentSchema = z.object({
  id: z.string(),
  receiptNo: z.string(),
  amount: Money,
  valueDate: z.string(),
  channel: z.string(),
  status: z.string(),
  principal: Money,
  interest: Money,
  fee: Money,
  penalty: Money,
  tax: Money,
  excess: Money,
  externalReference: z.string().nullable(),
  reversalReason: z.string().nullable(),
  receivedAt: isoDateTime(),
});

export const repaymentDto = (r: RepaymentRecord): z.infer<typeof RepaymentSchema> => ({
  id: r.id,
  receiptNo: r.receiptNo,
  amount: r.amount,
  valueDate: dayToIso(r.valueDay),
  channel: r.channel,
  status: r.status,
  principal: r.allocation.principal,
  interest: r.allocation.interest,
  fee: r.allocation.fee,
  penalty: r.allocation.penalty,
  tax: r.allocation.tax,
  excess: r.allocation.excess,
  externalReference: r.externalReference,
  reversalReason: r.reversalReason,
  receivedAt: r.receivedAt.toISOString(),
});

export const LoanListItemDto = apiSchema(
  'LendingLoanListItem',
  z.object({
    id: z.string(),
    loanNumber: z.string(),
    status: z.string(),
    principal: Money,
    outstanding: Money,
    daysPastDue: z.int(),
    borrower: z.object({ id: z.string(), fullName: z.string().nullable(), phoneNumber: z.string() }),
    productName: z.string(),
    providerName: z.string(),
    disbursementDate: z.string().nullable(),
    maturityDate: z.string().nullable(),
    createdAt: isoDateTime(),
  }),
);

export const LoanDetailDto = apiSchema(
  'LendingLoanDetail',
  z.object({
    view: LoanViewSchema,
    borrower: z.object({
      id: z.string(),
      fullName: z.string().nullable(),
      phoneNumber: z.string(),
      isNpl: z.boolean(),
    }),
    application: z.object({ id: z.string(), applicationNo: z.string() }),
    repayments: z.array(RepaymentSchema),
    disbursements: z.array(
      z.object({
        id: z.string(),
        attemptNo: z.int(),
        status: z.string(),
        amount: Money,
        creditAccount: z.string(),
        cbsReference: z.string().nullable(),
        httpStatus: z.int().nullable(),
        errorMessage: z.string().nullable(),
        resolutionNote: z.string().nullable(),
        createdAt: isoDateTime(),
        completedAt: isoDateTime().nullable(),
      }),
    ),
    journals: z.array(
      z.object({
        id: z.string(),
        journalNo: z.string(),
        businessDate: z.string(),
        type: z.string(),
        description: z.string(),
        total: Money,
        lines: z.array(
          z.object({ code: z.string(), name: z.string(), debit: Money, credit: Money, memo: z.string().nullable() }),
        ),
      }),
    ),
  }),
);

export const RepaymentRowDto = apiSchema(
  'LendingRepaymentRow',
  z.object({
    id: z.string(),
    at: isoDateTime(),
    reference: z.string().nullable(),
    receiptNo: z.string().nullable(),
    valueDate: z.string(),
    loan: z.object({
      id: z.string(),
      loanNumber: z.string(),
      borrower: z.object({ fullName: z.string().nullable(), phoneNumber: z.string() }),
      providerName: z.string(),
    }),
    channel: z.string(),
    creditAccount: z.string().nullable(),
    amount: Money,
    portions: z
      .object({ principal: Money, interest: Money, fee: Money, penalty: Money, tax: Money, excess: Money })
      .nullable(),
    status: z.string(),
    note: z.string().nullable(),
  }),
);

export const RepaymentTotalsDto = apiSchema(
  'LendingRepaymentTotals',
  z.object({ repaymentCount: z.int(), failedCount: z.int(), posted: Money }),
);
