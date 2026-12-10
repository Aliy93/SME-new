/** The approval actions of money movements on loans (see ServicingApprovalHandlers). */
export const SERVICING_ACTIONS = {
  manualRepayment: 'lending.repayments.manual',
  settlePayment: 'lending.payments.settle',
  reverseRepayment: 'lending.repayments.reverse',
  writeOff: 'lending.loans.write-off',
  refund: 'lending.loans.refund',
} as const;
