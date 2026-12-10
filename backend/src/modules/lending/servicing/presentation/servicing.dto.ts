import { z } from 'zod';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { dayFromInstant, dayToIso } from '#modules/lending/domain/business-date.js';
import type { UnbookedPaymentRow } from '../application/ports/payment-intent.repository.js';
import type { EvidenceRecord } from '../application/ports/repayment-evidence.repository.js';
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
  /** Charges given back because the payment is dated before it was recorded. */
  givenBack: Money,
  reversalReason: z.string().nullable(),
  receivedAt: isoDateTime(),
});

/** As staff see it: how the money came in, the maker's note and the receipt behind it. */
export const StaffRepaymentSchema = RepaymentSchema.extend({
  /** Manual receipts: CASH, BANK_TRANSFER, CHEQUE or OTHER. */
  paymentSource: z.string().nullable(),
  note: z.string().nullable(),
  evidence: z.object({ id: z.string(), fileName: z.string() }).nullable(),
});

export const staffRepaymentDto = (
  r: RepaymentRecord,
  evidence: EvidenceRecord | null,
): z.infer<typeof StaffRepaymentSchema> => ({
  ...repaymentDto(r),
  paymentSource: r.paymentSource,
  note: r.note,
  evidence: evidence ? { id: evidence.id, fileName: evidence.fileName } : null,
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
  givenBack: r.giveBack ? r.giveBack.interest + r.giveBack.penalty + r.giveBack.tax : 0,
  reversalReason: r.reversalReason,
  receivedAt: r.receivedAt.toISOString(),
});

/** An uploaded receipt or bank slip. */
export const EvidenceDto = apiSchema(
  'LendingRepaymentEvidence',
  z.object({ id: z.string(), fileName: z.string(), mimeType: z.string(), sizeBytes: z.int() }),
);

/** What a loan owed on a day a payment is dated. */
export const PaymentDateDto = apiSchema(
  'LendingPaymentDate',
  z.object({
    /** What settling the loan on that day would have cost; null for a day it takes no payment. */
    owed: Money.nullable(),
    /** The earliest date the settings and the loan's history allow. */
    earliest: z.string(),
    /** What keeps it from being earlier. */
    earliestReason: z.enum(['PAYOUT', 'LAST_PAYMENT', 'SETTING']),
    latest: z.string(),
  }),
);

/** A wallet payment that is not on its loan. */
export const UnbookedPaymentDto = apiSchema(
  'LendingUnbookedPayment',
  z.object({
    id: z.string(),
    transactionId: z.string(),
    status: z.string(),
    amount: Money,
    /** What the gateway said was paid, when it is not the amount asked for. */
    reportedAmount: Money.nullable(),
    gatewayReference: z.string().nullable(),
    failureCode: z.string().nullable(),
    failureReason: z.string().nullable(),
    startedAt: isoDateTime(),
    /** The business day it was started: the likely payment date. */
    startedOn: z.string(),
    loan: z.object({
      id: z.string(),
      loanNumber: z.string(),
      status: z.string(),
      providerName: z.string(),
      borrower: z.object({ fullName: z.string().nullable(), phoneNumber: z.string() }),
    }),
  }),
);

export const unbookedPaymentDto = (p: UnbookedPaymentRow): ApiDto<typeof UnbookedPaymentDto> => ({
  id: p.id,
  transactionId: p.transactionId,
  status: p.status,
  amount: p.amount,
  reportedAmount: p.reportedAmount,
  gatewayReference: p.gatewayReference,
  failureCode: p.failureCode,
  failureReason: p.failureReason,
  startedAt: p.createdAt.toISOString(),
  startedOn: dayToIso(dayFromInstant(p.createdAt)),
  loan: p.loan,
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
    borrower: z.object({
      id: z.string(),
      fullName: z.string().nullable(),
      phoneNumber: z.string(),
      branchCode: z.string().nullable(),
    }),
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
      branchCode: z.string().nullable(),
    }),
    application: z.object({ id: z.string(), applicationNo: z.string() }),
    repayments: z.array(StaffRepaymentSchema),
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
