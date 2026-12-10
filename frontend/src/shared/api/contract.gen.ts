/* eslint-disable */
// ─────────────────────────────────────────────────────────────────────────────
// GENERATED FILE — do not edit. Source: contracts/openapi.json (backend).
// Regenerate: npm run api:generate · Verify: npm run api:check
// ─────────────────────────────────────────────────────────────────────────────

/** Hash of the contract this file was generated from. */
export const CONTRACT_HASH = '609383f978fec354';

export interface ApprovalPolicyEntry {
  action: string;
  checkerPermissions: string[];
  required: boolean;
  resourceType: string;
}

export interface ApprovalPresentation {
  comparedWith: "NOW" | "AT_REQUEST" | null;
  drifted: boolean;
  impact: string[];
  reason: string | null;
  rows: Array<{
    after: {
      mono?: boolean;
      muted?: boolean;
      text: string;
      type: "text";
    } | {
      text: string;
      type: "long";
    } | {
      href: string;
      text: string;
      type: "file";
    } | {
      hex: string;
      type: "color";
    } | {
      color: string;
      icon: string;
      type: "icon";
    } | {
      items: string[];
      type: "list";
    } | {
      columns: string[];
      rows: string[][];
      type: "table";
    };
    before: {
      mono?: boolean;
      muted?: boolean;
      text: string;
      type: "text";
    } | {
      text: string;
      type: "long";
    } | {
      href: string;
      text: string;
      type: "file";
    } | {
      hex: string;
      type: "color";
    } | {
      color: string;
      icon: string;
      type: "icon";
    } | {
      items: string[];
      type: "list";
    } | {
      columns: string[];
      rows: string[][];
      type: "table";
    } | null;
    changed: boolean;
    label: string;
  }>;
  sentence: string;
  subject: {
    href: string | null;
    label: string;
    name: string;
  } | null;
}

export interface ApprovalRequest {
  action: string;
  after: Record<string, unknown> | null;
  before: Record<string, unknown> | null;
  canCancel: boolean;
  canDecide: boolean;
  changes: {
    after: unknown;
    before: unknown;
    field: string;
  }[];
  checker: {
    id: string;
    name: string;
  } | null;
  checkerComment: string | null;
  checkerPermissions: string[];
  createdAt: string;
  decidedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  expiresAt: string;
  id: string;
  maker: {
    id: string;
    name: string;
  };
  makerComment: string | null;
  presentation?: {
    comparedWith: "NOW" | "AT_REQUEST" | null;
    drifted: boolean;
    impact: string[];
    reason: string | null;
    rows: Array<{
      after: {
        mono?: boolean;
        muted?: boolean;
        text: string;
        type: "text";
      } | {
        text: string;
        type: "long";
      } | {
        href: string;
        text: string;
        type: "file";
      } | {
        hex: string;
        type: "color";
      } | {
        color: string;
        icon: string;
        type: "icon";
      } | {
        items: string[];
        type: "list";
      } | {
        columns: string[];
        rows: string[][];
        type: "table";
      };
      before: {
        mono?: boolean;
        muted?: boolean;
        text: string;
        type: "text";
      } | {
        text: string;
        type: "long";
      } | {
        href: string;
        text: string;
        type: "file";
      } | {
        hex: string;
        type: "color";
      } | {
        color: string;
        icon: string;
        type: "icon";
      } | {
        items: string[];
        type: "list";
      } | {
        columns: string[];
        rows: string[][];
        type: "table";
      } | null;
      changed: boolean;
      label: string;
    }>;
    sentence: string;
    subject: {
      href: string | null;
      label: string;
      name: string;
    } | null;
  } | null;
  resourceId: string | null;
  resourceType: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "EXPIRED" | "FAILED";
  summary: string;
  version: number;
}

export interface ApprovalSummary {
  inbox: number;
  mine: number;
}

export interface ApprovalTicket {
  action: string;
  approvalId: string;
  expiresAt: string;
  resourceId: string | null;
  resourceType: string;
  status: "PENDING";
  summary: string;
}

export interface AuditActivity {
  byCategory: {
    category: string;
    count: number;
  }[];
  denied: number;
  distinctActors: number;
  failures: number;
  topActions: {
    action: string;
    count: number;
  }[];
  total: number;
}

export interface AuditChange {
  fields: {
    after: unknown;
    before: unknown;
    field: string;
    redacted?: boolean;
  }[];
  operation: "create" | "update" | "delete" | "restore";
  proposed?: boolean;
  resourceId: string | null;
  resourceType: string;
}

export interface AuditCheckpoint {
  archiveRef: string | null;
  createdAt: string;
  createdBy: string | null;
  fromSeq: string | null;
  hash: string;
  id: string;
  kind: "ANCHOR" | "PURGE";
  recordCount: number;
  seq: string;
}

export interface AuditFacets {
  actions: {
    action: string;
    count: number;
  }[];
  resourceTypes: string[];
}

export interface AuditIntegrityReport {
  anchorsChecked: number;
  break: {
    id: string | null;
    reason: "UNSEALED" | "CHAIN_BROKEN" | "HASH_MISMATCH" | "ANCHOR_MISMATCH";
    seq: string;
  } | null;
  checked: number;
  durationMs: number;
  firstSeq: string | null;
  headHash: string | null;
  lastSeq: string | null;
  startsAfterPurge: {
    archiveRef: string | null;
    seq: string;
  } | null;
  status: "INTACT" | "BROKEN" | "EMPTY";
  verifiedAt: string;
}

export interface AuditLog {
  action: string;
  actorId: string | null;
  actorUsername: string | null;
  category: "AUTHENTICATION" | "AUTHORIZATION" | "DATA_ACCESS" | "DATA_CHANGE" | "FINANCIAL" | "SECURITY" | "SYSTEM";
  changes: Array<{
    fields: {
      after: unknown;
      before: unknown;
      field: string;
      redacted?: boolean;
    }[];
    operation: "create" | "update" | "delete" | "restore";
    proposed?: boolean;
    resourceId: string | null;
    resourceType: string;
  }>;
  correlationId: string | null;
  errorCode: string | null;
  hash: string | null;
  id: string;
  ipAddress: string | null;
  metadata: Record<string, unknown> | null;
  occurredAt: string;
  outcome: "SUCCESS" | "FAILURE" | "DENIED";
  prevHash: string | null;
  resourceId: string | null;
  resourceType: string | null;
  seq: string;
  userAgent: string | null;
}

export interface ComplianceOverview {
  audit: {
    firstSeq: string | null;
    headHash: string | null;
    keyConfigured: boolean;
    lastSeq: string | null;
    newest: string | null;
    oldest: string | null;
    total: number;
    unsealed: number;
  };
  jobs: Array<{
    everyMs: number;
    lastError: string | null;
    lastFinishedAt: string | null;
    lastStartedAt: string | null;
    lastStatus: "success" | "failed" | "skipped" | null;
    name: string;
    nextRunAt: string | null;
  }>;
  lockout: {
    lockoutMinutes: number;
    maxFailedAttempts: number;
  };
  mfa: {
    requiredRoles: string[];
  };
  password: {
    changeOnFirstLogin: boolean;
    expiryWarningDays: number;
    historyCount: number;
    maxAgeDays: number;
    minAgeHours: number;
    minLength: number;
    requireDigit: boolean;
    requireLowercase: boolean;
    requireSymbol: boolean;
    requireUppercase: boolean;
  };
  retention: {
    enabled: boolean;
    intervalHours: number;
    policies: Array<{
      archive: boolean;
      basis: string | null;
      dataset: string;
      description: string;
      id: string;
      retentionDays: number;
    }>;
  };
  session: {
    absoluteHours: number;
    idleTimeoutMinutes: number;
    maxConcurrent: number;
    newDeviceAlerts: boolean;
  };
}

export interface DocumentFile {
  content: string;
  contentType: string;
  filename: string;
  size: number;
}

export interface DocumentSource {
  canSend: boolean;
  key: string;
}

export type ErrorCode = "INTERNAL_ERROR" | "VALIDATION_FAILED" | "BAD_REQUEST" | "NOT_FOUND" | "ROUTE_NOT_FOUND" | "METHOD_NOT_ALLOWED" | "CONFLICT" | "CONCURRENCY_CONFLICT" | "BUSINESS_RULE_VIOLATION" | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "RATE_LIMITED" | "SERVICE_UNAVAILABLE" | "UNAUTHENTICATED" | "AUTH_INVALID_CREDENTIALS" | "AUTH_ACCOUNT_LOCKED" | "AUTH_ACCOUNT_DISABLED" | "AUTH_TOKEN_INVALID" | "AUTH_TOKEN_EXPIRED" | "AUTH_SESSION_EXPIRED" | "AUTH_SESSION_REVOKED" | "AUTH_REFRESH_TOKEN_INVALID" | "AUTH_REFRESH_TOKEN_REUSED" | "AUTH_MFA_INVALID_CODE" | "AUTH_MFA_CHALLENGE_INVALID" | "AUTH_MFA_TOO_MANY_ATTEMPTS" | "AUTH_MFA_METHOD_UNSUPPORTED" | "AUTH_EXTERNAL_TOKEN_INVALID" | "AUTH_EXTERNAL_IDENTITY_UNLINKED" | "AUTH_PROVIDER_UNAVAILABLE" | "AUTH_PASSWORD_CHANGE_INVALID" | "AUTH_PASSWORD_RESET_INVALID" | "APPROVAL_NOT_PENDING" | "APPROVAL_SELF_DECISION" | "APPROVAL_ALREADY_PENDING" | "FORBIDDEN" | "SERVICE_AUTH_FAILED" | "PAYLOAD_ENCRYPTION_REQUIRED" | "PAYLOAD_DECRYPTION_FAILED" | "IDEMPOTENCY_KEY_MISSING" | "IDEMPOTENCY_KEY_INVALID" | "IDEMPOTENCY_IN_PROGRESS" | "IDEMPOTENCY_KEY_REUSED" | "EXTERNAL_SERVICE_ERROR" | "EXTERNAL_SERVICE_TIMEOUT" | "EXTERNAL_SERVICE_UNAVAILABLE";

export interface LendingAccountingOverview {
  funds: {
    available: number;
    cash: number;
    reserved: number;
  };
  taxPayable: number;
}

export interface LendingAccountsRefreshed {
  accounts: Array<{
    accountName: string | null;
    accountNumber: string;
    chosen: boolean;
  }>;
  fullName: string | null;
}

export interface LendingAccrualRun {
  errors: {
    loanId: string;
    message: string;
  }[];
  failed: number;
  interest: number;
  nplFlagged: number;
  penalty: number;
  posted: number;
  processed: number;
  tax: number;
  toDay: string;
}

export interface LendingApplicationApproved {
  disbursement: string;
  loanId: string;
}

export interface LendingApplicationDetail {
  answers: {
    name: string;
    value: string;
  }[];
  applicationNo: string;
  approvedAmount: number | null;
  borrower: {
    fullName: string | null;
    id: string;
    isNpl: boolean;
    phoneNumber: string;
    status: string;
  };
  checklist: Array<{
    approved: {
      expiresOn: string | null;
      fileName: string | null;
      id: string;
      reviewedAt: string | null;
      reviewedByName: string | null;
      value: string | null;
      version: number;
    } | null;
    kind: string;
    name: string;
    pendingId: string | null;
    providerName: string | null;
    satisfied: boolean;
    scope: string;
    status: string;
    typeId: string;
  }>;
  createdAt: string;
  disbursementAccount: string;
  documentSnapshot: Array<{
    approvedAt: string | null;
    approvedBy: string | null;
    documentId: string;
    documentTypeId: string;
    expiresOn: string | null;
    fileName: string | null;
    name: string;
    scope: string;
    value: string | null;
    version: number;
  }>;
  eligibleAmount: number | null;
  hold: {
    available: number | null;
    code: "CLOSES" | "BANK_CHECKING" | "BANK_UNAVAILABLE" | "APPLICATIONS_PAUSED" | "DISBURSEMENTS_PAUSED" | "PROVIDER_NOT_LENDING" | "NOT_ENOUGH_FUNDS";
    reason: string;
  } | null;
  id: string;
  lapsesAt: string | null;
  legacyDocuments: {
    fileName: string;
    id: string;
    mimeType: string;
    name: string;
    sizeBytes: number;
    uploadedAt: string;
  }[];
  loanId: string | null;
  now: {
    breakdown: Array<{
      matchedRule: string | null;
      parameter: string;
      points: number;
      weight: number;
    }>;
    eligible: boolean;
    limits: {
      ceiling: number;
      cyclePercent: number | null;
      cycleStage: string | null;
      outstandingWithProvider: number;
      productMax: number;
      tierMax: number | null;
    };
    maxAmount: number;
    maxScore: number | null;
    minAmount: number;
    reason: string;
    score: number | null;
  } | null;
  productId: string;
  productName: string;
  providerId: string;
  providerName: string;
  requestedAmount: number;
  requiresReview: boolean;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  score: number | null;
  status: string;
}

export interface LendingApplicationListItem {
  applicationNo: string;
  approvedAmount: number | null;
  borrower: {
    fullName: string | null;
    id: string;
    isNpl: boolean;
    phoneNumber: string;
  };
  createdAt: string;
  id: string;
  product: {
    id: string;
    name: string;
    requiresReview: boolean;
  };
  providerName: string;
  requestedAmount: number;
  score: number | null;
  status: string;
}

export interface LendingApplicationSubmitted {
  applicationId: string;
  applicationNo: string;
  disbursement: string | null;
  loanId: string | null;
  status: string;
}

export interface LendingBorrowerAccount {
  accountName: string | null;
  accountNumber: string;
  chosen: boolean;
  source: string;
  verifiedAt: string;
}

export interface LendingBorrowerAgingRow {
  accounts: string[];
  borrowerId: string;
  borrowerName: string | null;
  classification: string;
  daysPastDue: number;
  fee: number;
  interest: number;
  loanNumbers: string[];
  overduePrincipal: number;
  penalty: number;
  phoneNumber: string;
  principal: number;
  providers: string[];
  tax: number;
  totalOutstanding: number;
  worstLoanId: string;
}

export interface LendingBorrowerApplication {
  applicationNo: string;
  approvedAmount: number | null;
  checklist: Array<{
    approved: {
      expiresOn: string | null;
      fileName: string | null;
      value: string | null;
    } | null;
    description: string;
    kind: string;
    name: string;
    pending: {
      expiresOn: string | null;
      fileName: string | null;
      submittedAt: string;
      value: string | null;
    } | null;
    providerName: string | null;
    rejected: {
      reason: string | null;
    } | null;
    requiresExpiry: boolean;
    satisfied: boolean;
    status: string;
    typeId: string;
  }>;
  createdAt: string;
  documents: {
    name: string;
    version: number;
  }[];
  id: string;
  lapsesAt: string | null;
  loanId: string | null;
  productName: string;
  providerName: string;
  requestedAmount: number;
  reviewHours: number;
  reviewNote: string | null;
  status: string;
}

export interface LendingBorrowerDetail {
  accounts: Array<{
    accountName: string | null;
    accountNumber: string;
    chosen: boolean;
    chosenAt: string | null;
    source: string;
    verifiedAt: string;
  }>;
  applications: {
    applicationNo: string;
    createdAt: string;
    id: string;
    productName: string;
    requestedAmount: number;
    status: string;
  }[];
  branch: {
    code: string;
    district: string | null;
    name: string | null;
    source: string | null;
  } | null;
  dataRows: {
    data: Record<string, unknown>;
    dataSet: string;
    providerName: string;
    updatedAt: string;
  }[];
  documents: Array<{
    borrower: {
      fullName: string | null;
      id: string;
      phoneNumber: string;
    };
    borrowerId: string;
    documentTypeId: string;
    expiresOn: string | null;
    fileName: string | null;
    id: string;
    loanWaiting: {
      amount: number;
      applicationNo: string;
      productName: string;
    } | null;
    mimeType: string | null;
    overdue: boolean;
    providerId: string | null;
    providerName: string | null;
    replacesApproved: boolean;
    reviewedAt: string | null;
    reviewedByName: string | null;
    reviewNote: string | null;
    sha256: string | null;
    sizeBytes: number | null;
    status: string;
    submittedAt: string;
    typeName: string;
    value: string | null;
    version: number;
  }>;
  firstSeenAt: string;
  fullName: string | null;
  id: string;
  isNpl: boolean;
  lastSeenAt: string;
  nplSince: string | null;
  phoneNumber: string;
  phones: string[];
  status: string;
}

export interface LendingBorrowerDocument {
  borrower: {
    fullName: string | null;
    id: string;
    phoneNumber: string;
  };
  borrowerId: string;
  documentTypeId: string;
  expiresOn: string | null;
  fileName: string | null;
  id: string;
  loanWaiting: {
    amount: number;
    applicationNo: string;
    productName: string;
  } | null;
  mimeType: string | null;
  overdue: boolean;
  providerId: string | null;
  providerName: string | null;
  replacesApproved: boolean;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  status: string;
  submittedAt: string;
  typeName: string;
  value: string | null;
  version: number;
}

export interface LendingBorrowerDocumentDetail {
  document: {
    borrowerId: string;
    documentTypeId: string;
    expiresOn: string | null;
    fileName: string | null;
    id: string;
    mimeType: string | null;
    providerId: string | null;
    reviewedAt: string | null;
    reviewedByName: string | null;
    reviewNote: string | null;
    sha256: string | null;
    sizeBytes: number | null;
    status: string;
    submittedAt: string;
    value: string | null;
    version: number;
  };
  duplicates: Array<{
    borrower: {
      fullName: string | null;
      id: string;
      phoneNumber: string;
    };
    id: string;
    typeName: string;
  }>;
  duplicatesElsewhere: number;
  history: Array<{
    borrowerId: string;
    documentTypeId: string;
    expiresOn: string | null;
    fileName: string | null;
    id: string;
    mimeType: string | null;
    providerId: string | null;
    reviewedAt: string | null;
    reviewedByName: string | null;
    reviewNote: string | null;
    sha256: string | null;
    sizeBytes: number | null;
    status: string;
    submittedAt: string;
    value: string | null;
    version: number;
  }>;
  scopeNote: string | null;
  type: {
    description: string;
    kind: string;
    name: string;
    providerName: string | null;
    requiresExpiry: boolean;
    scope: string;
  } | null;
}

export interface LendingBorrowerDocumentItem {
  approved: {
    expiresOn: string | null;
    fileName: string | null;
    value: string | null;
  } | null;
  description: string;
  kind: string;
  name: string;
  pending: {
    expiresOn: string | null;
    fileName: string | null;
    submittedAt: string;
    value: string | null;
  } | null;
  providerName: string | null;
  rejected: {
    reason: string | null;
  } | null;
  requiresExpiry: boolean;
  satisfied: boolean;
  status: string;
  typeId: string;
}

export interface LendingBorrowerEligibility {
  accounts: Array<{
    accountName: string | null;
    accountNumber: string;
    chosen: boolean;
  }>;
  documents: Array<{
    approved: {
      expiresOn: string | null;
      fileName: string | null;
      value: string | null;
    } | null;
    description: string;
    kind: string;
    name: string;
    pending: {
      expiresOn: string | null;
      fileName: string | null;
      submittedAt: string;
      value: string | null;
    } | null;
    providerName: string | null;
    rejected: {
      reason: string | null;
    } | null;
    requiresExpiry: boolean;
    satisfied: boolean;
    status: string;
    typeId: string;
  }>;
  documentsReady: boolean;
  documentsSent: boolean;
  eligible: boolean;
  maxAmount: number;
  minAmount: number;
  product: {
    name: string;
    requiresReview: boolean;
  } | null;
  reason: string;
  reasonCode: "ELIGIBLE" | "PRODUCT_UNAVAILABLE" | "APPLICATIONS_PAUSED" | "DISBURSEMENTS_PAUSED" | "ACCOUNT_BLOCKED" | "SERIOUSLY_OVERDUE" | "WRITTEN_OFF_BEFORE" | "NOT_ON_LIST" | "TOO_MANY_OPEN" | "ALREADY_OPEN" | "APPLICATION_PENDING" | "AWAITING_DOCUMENTS" | "NOT_ALONGSIDE" | "EXCLUSIVE_OPEN" | "PROFILE_MISMATCH" | "LENDER_NOT_READY" | "BANK_CHECKING" | "BANK_UNAVAILABLE" | "SCORE_TOO_LOW" | "PRODUCT_UNAVAILABLE_NOW" | "CYCLE_LOCKED" | "LIMIT_REACHED" | "BELOW_MINIMUM";
  reasonParams: Record<string, string | number>;
  reviewHours: number;
  terms: {
    alreadyAccepted: boolean;
    content: string;
    id: string;
    version: number;
  } | null;
}

export interface LendingBorrowerHome {
  accounts: Array<{
    accountName: string | null;
    accountNumber: string;
    chosen: boolean;
  }>;
  loans: Array<{
    accruedThrough: string | null;
    amountDueNow: number;
    asOf: string;
    closedAt: string | null;
    createdAt: string;
    credit: number;
    currency: string;
    daysPastDue: number;
    disbursementAccount: string;
    disbursementDate: string | null;
    id: string;
    installments: {
      dueDate: string;
      number: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalDue: number;
      principalPaid: number;
      status: string;
    }[];
    lifetime: {
      feeCharged: number;
      feePaid: number;
      interestAccrued: number;
      interestPaid: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalPaid: number;
      taxAccrued: number;
      taxPaid: number;
      writtenOff: number;
    };
    loanNumber: string;
    maturityDate: string | null;
    nextInstallment: {
      amount: number;
      charges: number;
      dueDate: string;
      number: number;
      payToday: number;
      principal: number;
      principalDueBy: number;
    } | null;
    outstanding: {
      fee: number;
      interest: number;
      penalty: number;
      principal: number;
      tax: number;
      total: number;
    };
    overduePrincipal: number;
    payoutUnconfirmed: boolean;
    principal: number;
    productName: string;
    providerId: string;
    providerName: string;
    repaymentBehavior: string | null;
    staffRepaymentPending: boolean;
    status: string;
    terms: Record<string, unknown>;
  }>;
  pending: {
    amount: number;
    id: string;
    productName: string;
    providerId: string;
    status: string;
  }[];
  providers: {
    colorHex: string;
    icon: string;
    id: string;
    name: string;
    openLoans: number;
  }[];
}

export interface LendingBorrowerListItem {
  activeLoans: number;
  branchCode: string | null;
  fullName: string | null;
  id: string;
  isNpl: boolean;
  lastSeenAt: string;
  loanCount: number;
  maxDaysPastDue: number;
  phoneNumber: string;
  status: string;
}

export interface LendingBorrowerLoan {
  accruedThrough: string | null;
  amountDueNow: number;
  asOf: string;
  closedAt: string | null;
  createdAt: string;
  credit: number;
  currency: string;
  daysPastDue: number;
  disbursementAccount: string;
  disbursementDate: string | null;
  id: string;
  installments: {
    dueDate: string;
    number: number;
    penaltyAccrued: number;
    penaltyPaid: number;
    principalDue: number;
    principalPaid: number;
    status: string;
  }[];
  lifetime: {
    feeCharged: number;
    feePaid: number;
    interestAccrued: number;
    interestPaid: number;
    penaltyAccrued: number;
    penaltyPaid: number;
    principalPaid: number;
    taxAccrued: number;
    taxPaid: number;
    writtenOff: number;
  };
  loanNumber: string;
  maturityDate: string | null;
  nextInstallment: {
    amount: number;
    charges: number;
    dueDate: string;
    number: number;
    payToday: number;
    principal: number;
    principalDueBy: number;
  } | null;
  outstanding: {
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    tax: number;
    total: number;
  };
  overduePrincipal: number;
  payoutUnconfirmed: boolean;
  principal: number;
  productName: string;
  providerName: string;
  repaymentBehavior: string | null;
  staffRepaymentPending: boolean;
  status: string;
  terms: Record<string, unknown>;
}

export interface LendingBorrowerLoanDetail {
  loan: {
    accruedThrough: string | null;
    amountDueNow: number;
    asOf: string;
    closedAt: string | null;
    createdAt: string;
    credit: number;
    currency: string;
    daysPastDue: number;
    disbursementAccount: string;
    disbursementDate: string | null;
    id: string;
    installments: {
      dueDate: string;
      number: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalDue: number;
      principalPaid: number;
      status: string;
    }[];
    lifetime: {
      feeCharged: number;
      feePaid: number;
      interestAccrued: number;
      interestPaid: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalPaid: number;
      taxAccrued: number;
      taxPaid: number;
      writtenOff: number;
    };
    loanNumber: string;
    maturityDate: string | null;
    nextInstallment: {
      amount: number;
      charges: number;
      dueDate: string;
      number: number;
      payToday: number;
      principal: number;
      principalDueBy: number;
    } | null;
    outstanding: {
      fee: number;
      interest: number;
      penalty: number;
      principal: number;
      tax: number;
      total: number;
    };
    overduePrincipal: number;
    payoutUnconfirmed: boolean;
    principal: number;
    productName: string;
    providerName: string;
    repaymentBehavior: string | null;
    staffRepaymentPending: boolean;
    status: string;
    terms: Record<string, unknown>;
  };
  pendingPayment: {
    amount: number;
    expiresAt: string;
    transactionId: string;
  } | null;
  repayments: Array<{
    amount: number;
    channel: string;
    excess: number;
    externalReference: string | null;
    fee: number;
    givenBack: number;
    id: string;
    interest: number;
    penalty: number;
    principal: number;
    receiptNo: string;
    receivedAt: string;
    reversalReason: string | null;
    status: string;
    tax: number;
    valueDate: string;
  }>;
}

export interface LendingBorrowerMe {
  fullName: string | null;
  isNpl: boolean;
  isTest: boolean;
  openLoans: number;
  phoneNumber: string;
}

export interface LendingBorrowerOffers {
  accepts: boolean;
}

export interface LendingBorrowerProduct {
  code: string;
  description: string;
  durationDays: number;
  hasPenalties: boolean;
  id: string;
  installmentCount: number;
  interest: string;
  maxAmount: number;
  minAmount: number;
  name: string;
  providerColor: string;
  providerIcon: string;
  providerId: string;
  providerName: string;
  requiresReview: boolean;
  serviceFee: string;
}

export interface LendingBorrowerProfile {
  accounts: Array<{
    accountName: string | null;
    accountNumber: string;
    chosen: boolean;
    source: string;
    verifiedAt: string;
  }>;
  borrowed: number;
  documents: Array<{
    approved: {
      expiresOn: string | null;
      fileName: string | null;
      value: string | null;
    } | null;
    description: string;
    kind: string;
    name: string;
    pending: {
      expiresOn: string | null;
      fileName: string | null;
      submittedAt: string;
      value: string | null;
    } | null;
    providerName: string | null;
    rejected: {
      reason: string | null;
    } | null;
    requiresExpiry: boolean;
    satisfied: boolean;
    status: string;
    typeId: string;
  }>;
  loansByStatus: Record<string, number>;
  offersBySms: boolean;
  supportPhone: string | null;
}

export interface LendingBorrowerSignIn {
  expiresAt: string;
  isNew: boolean;
  isTest: boolean;
}

export interface LendingBranding {
  currency: string;
  formats: Record<string, string | number>;
  logo: string | null;
  name: string;
  supportPhone: string | null;
  testLoginEnabled: boolean;
}

export interface LendingCollectionPosition {
  available: number;
  component: "INTEREST" | "FEE" | "PENALTY" | "TAX";
  lastAccounts: {
    fromAccount: string;
    toAccount: string;
  } | null;
  pendingApprovalId: string | null;
  transferred: number;
}

export interface LendingCollectionTransfer {
  amount: number;
  approvedBy: string;
  component: "INTEREST" | "FEE" | "PENALTY" | "TAX";
  createdAt: string;
  fromAccount: string | null;
  id: string;
  journalNo: string;
  note: string | null;
  reference: string;
  requestedBy: string;
  reversalJournalNo: string | null;
  reversalReason: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  status: "POSTED" | "REVERSED";
  toAccount: string | null;
  transferredOn: string;
}

export interface LendingCreditScoring {
  bankSimulated: boolean;
  catalogue: {
    group: string;
    key: string;
    label: string;
    options?: string[];
    source: string;
    strict?: boolean;
    type: string;
    unit?: string;
  }[];
  dataSets: Array<{
    columns: {
      isIdentifier: boolean;
      name: string;
      options?: string[];
      type: string;
    }[];
    id: string;
    name: string;
    recentUploads: Array<{
      acceptedRows: number;
      createdAt: string;
      fileName: string;
      id: string;
      rejectedRows: number;
      totalRows: number;
      uploadedBy: string | null;
    }>;
    rowCount: number;
    version: number;
  }>;
  model: {
    parameters: {
      field: string;
      rules: {
        field: string;
        operator: string;
        score: number;
        value: string;
      }[];
      weight: number;
    }[];
    split: boolean;
  };
  providerId: string;
}

export interface LendingDashboard {
  attention: {
    count: number;
    href: string;
    kind: string;
  }[];
  borrowersServed: number;
  businessDate: string;
  canSeeAccounting: boolean;
  canSeeReports: boolean;
  devSwitches: string[];
  fund: {
    capital: number;
    ledgerBalanced: boolean;
    taxCollectedUnremitted: number;
    taxPayable: number;
  } | null;
  lentToDate: {
    amount: number;
    loans: number;
  };
  monthStart: string;
  movement: {
    chart: {
      collected: number;
      date: string;
      disbursed: number;
    }[];
    month: {
      collected: {
        amount: number;
        excess: number;
        fee: number;
        interest: number;
        penalty: number;
        principal: number;
        tax: number;
      };
      disbursed: number;
    };
    today: {
      collected: number;
      disbursed: number;
    };
  };
  portfolio: Array<{
    accruedThrough: string | null;
    activeLoans: number;
    cash: number | null;
    fee: number;
    interest: number;
    nplBorrowers: number;
    overduePrincipal: number;
    par1: number;
    par30: number;
    par90: number;
    penalty: number;
    principal: number;
    providerId: string;
    providerName: string;
    reserved: number | null;
    tax: number;
    totalOutstanding: number;
  }>;
  products: {
    activeLoans: number;
    disbursedAmount: number;
    disbursedLoans: number;
    paidOffLoans: number;
    par30: number;
    pastDueLoans: number;
    principalOutstanding: number;
    productId: string;
    productName: string;
    providerName: string;
    status: string;
    writtenOffLoans: number;
  }[];
  providerId: string | null;
  providers: {
    id: string;
    name: string;
  }[];
  statuses: {
    key: string;
    label: string;
    loans: number;
  }[];
  totals: {
    available: number | null;
    fee: number;
    interest: number;
    loans: number;
    npl: number;
    outstanding: number;
    overduePrincipal: number;
    par1: number;
    par30: number;
    penalty: number;
    principal: number;
    tax: number;
  };
}

export interface LendingDataSet {
  columns: {
    isIdentifier: boolean;
    name: string;
    options?: string[];
    type: string;
  }[];
  id: string;
  name: string;
  recentUploads: Array<{
    acceptedRows: number;
    createdAt: string;
    fileName: string;
    id: string;
    rejectedRows: number;
    totalRows: number;
    uploadedBy: string | null;
  }>;
  rowCount: number;
  version: number;
}

export interface LendingDataUploadResult {
  accepted: number;
  rejected: number;
  rejections: {
    reason: string;
    row: number;
  }[];
  totalRows: number;
}

export interface LendingDisbursementCounts {
  counts: Record<string, number>;
  disbursementsEnabled: boolean;
}

export interface LendingDisbursementQueueRun {
  attempted: number;
  bookedUnconfirmed: number;
  markedUnknown: number;
  paused: boolean;
  results: Record<string, number>;
}

export interface LendingDisbursementReport {
  page: number;
  pageSize: number;
  rows: Array<{
    attempts: number;
    borrowerId: string;
    borrowerName: string | null;
    borrowerPhone: string;
    cbsReference: string | null;
    completedAt: string | null;
    creditAccount: string;
    credited: number;
    debitAccount: string | null;
    disbursementDate: string | null;
    error: string | null;
    httpStatus: number | null;
    loanId: string;
    loanNumber: string;
    loanStatus: string;
    maturityDate: string | null;
    outcome: "PAID_OUT" | "FAILED" | "AWAITING" | "RETURNED";
    principal: number;
    product: string;
    provider: string;
    requestedAt: string | null;
    returnedAt: string | null;
    returnReference: string | null;
    status: string | null;
  }>;
  total: number;
  totals: {
    byOutcome: {
      AWAITING: {
        loans: number;
        principal: number;
      };
      FAILED: {
        loans: number;
        principal: number;
      };
      PAID_OUT: {
        loans: number;
        principal: number;
      };
      RETURNED: {
        loans: number;
        principal: number;
      };
    };
    credited: number;
    loans: number;
    principal: number;
  };
}

export interface LendingDisbursementRow {
  amount: number;
  attemptNo: number;
  cbsReference: string | null;
  completedAt: string | null;
  createdAt: string;
  creditAccount: string;
  errorMessage: string | null;
  httpStatus: number | null;
  id: string;
  loan: {
    borrower: {
      fullName: string | null;
      phoneNumber: string;
    };
    fundingAccountNo: string | null;
    id: string;
    loanNumber: string;
    providerName: string;
    status: string;
  };
  pendingApprovalId: string | null;
  status: string;
}

export interface LendingDocumentSubmitted {
  id: string;
  replacesApproved: boolean;
  version: number;
}

export interface LendingDocumentType {
  approvedDocuments: number;
  askAboveAmount: string | null;
  description: string;
  id: string;
  kind: string;
  name: string;
  products: {
    name: string;
    status: string;
  }[];
  providerId: string | null;
  providerName: string | null;
  requiresExpiry: boolean;
  scope: string;
  sortOrder: number;
  status: string;
  version: number;
}

export interface LendingEligibility {
  breakdown: Array<{
    matchedRule: string | null;
    parameter: string;
    points: number;
    weight: number;
  }>;
  eligible: boolean;
  limits: {
    ceiling: number;
    cyclePercent: number | null;
    cycleStage: string | null;
    outstandingWithProvider: number;
    productMax: number;
    tierMax: number | null;
  };
  maxAmount: number;
  maxScore: number | null;
  minAmount: number;
  reason: string;
  score: number | null;
}

export interface LendingEligibilityList {
  description: string | null;
  entryCount: number;
  fileName: string | null;
  id: string;
  name: string;
  productCount: number;
  providerId: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface LendingFile {
  content: string;
  contentType: string;
  filename: string;
  size: number;
}

export interface LendingFundUtilizationRow {
  available: number;
  capital: number;
  cash: number;
  disbursed: number;
  principalOutstanding: number;
  principalRecovered: number;
  providerId: string;
  providerName: string;
  reserved: number;
  utilization: number | null;
}

export interface LendingGeneralLedger {
  account: {
    code: string;
    id: string;
    name: string;
    provider: string;
    type: string;
  };
  closingBalance: number;
  openingBalance: number;
  rows: {
    balance: number;
    credit: number;
    date: string;
    debit: number;
    description: string;
    journalNo: string;
    type: string;
  }[];
}

export interface LendingIncomeRow {
  feeCollected: number;
  feeEarned: number;
  interestCollected: number;
  interestEarned: number;
  netIncome: number;
  penaltyCollected: number;
  penaltyEarned: number;
  providerId: string;
  providerName: string;
  taxCharged: number;
  taxCollected: number;
  writeOffs: number;
}

export interface LendingJournal {
  businessDate: string;
  createdAt: string;
  description: string;
  id: string;
  journalNo: string;
  lines: Array<{
    code: string;
    credit: number;
    debit: number;
    memo: string | null;
    name: string;
  }>;
  loan: {
    id: string;
    loanNumber: string;
  } | null;
  reversalOfId: string | null;
  total: number;
  type: string;
}

export interface LendingLedgerAccount {
  balance: number;
  code: string;
  id: string;
  isActive: boolean;
  name: string;
  systemKey: string;
  type: string;
}

export interface LendingLedgerCheck {
  actual: number;
  check: string;
  expected: number;
  ok: boolean;
  providerId: string;
  providerName: string;
}

export interface LendingLedgerProvider {
  code: string;
  id: string;
  name: string;
}

export interface LendingListImport {
  list: {
    description: string | null;
    entryCount: number;
    fileName: string | null;
    id: string;
    name: string;
    productCount: number;
    providerId: string;
    updatedAt: string;
    updatedBy: string | null;
  };
  rejections: {
    reason: string;
    row: number;
    value: string;
  }[];
  summary: {
    added: number;
    duplicatesInFile: number;
    inFile: number;
    rejected: number;
    removed: number;
    total: number;
    unchanged: number;
  };
}

export interface LendingLoanDetail {
  application: {
    applicationNo: string;
    id: string;
  };
  borrower: {
    branchCode: string | null;
    fullName: string | null;
    id: string;
    isNpl: boolean;
    phoneNumber: string;
  };
  disbursements: Array<{
    amount: number;
    attemptNo: number;
    cbsReference: string | null;
    completedAt: string | null;
    createdAt: string;
    creditAccount: string;
    errorMessage: string | null;
    httpStatus: number | null;
    id: string;
    resolutionNote: string | null;
    status: string;
  }>;
  journals: Array<{
    businessDate: string;
    description: string;
    id: string;
    journalNo: string;
    lines: Array<{
      code: string;
      credit: number;
      debit: number;
      memo: string | null;
      name: string;
    }>;
    total: number;
    type: string;
  }>;
  repayments: Array<{
    amount: number;
    channel: string;
    evidence: {
      fileName: string;
      id: string;
    } | null;
    excess: number;
    externalReference: string | null;
    fee: number;
    givenBack: number;
    id: string;
    interest: number;
    note: string | null;
    paymentSource: string | null;
    penalty: number;
    principal: number;
    receiptNo: string;
    receivedAt: string;
    reversalReason: string | null;
    status: string;
    tax: number;
    valueDate: string;
  }>;
  view: {
    accruedThrough: string | null;
    amountDueNow: number;
    asOf: string;
    closedAt: string | null;
    createdAt: string;
    credit: number;
    currency: string;
    daysPastDue: number;
    disbursementAccount: string;
    disbursementDate: string | null;
    id: string;
    installments: {
      dueDate: string;
      number: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalDue: number;
      principalPaid: number;
      status: string;
    }[];
    lifetime: {
      feeCharged: number;
      feePaid: number;
      interestAccrued: number;
      interestPaid: number;
      penaltyAccrued: number;
      penaltyPaid: number;
      principalPaid: number;
      taxAccrued: number;
      taxPaid: number;
      writtenOff: number;
    };
    loanNumber: string;
    maturityDate: string | null;
    nextInstallment: {
      amount: number;
      charges: number;
      dueDate: string;
      number: number;
      payToday: number;
      principal: number;
      principalDueBy: number;
    } | null;
    outstanding: {
      fee: number;
      interest: number;
      penalty: number;
      principal: number;
      tax: number;
      total: number;
    };
    overduePrincipal: number;
    principal: number;
    productName: string;
    providerName: string;
    repaymentBehavior: string | null;
    status: string;
    terms: Record<string, unknown>;
  };
}

export interface LendingLoanListItem {
  borrower: {
    branchCode: string | null;
    fullName: string | null;
    id: string;
    phoneNumber: string;
  };
  createdAt: string;
  daysPastDue: number;
  disbursementDate: string | null;
  id: string;
  loanNumber: string;
  maturityDate: string | null;
  outstanding: number;
  principal: number;
  productName: string;
  providerName: string;
  status: string;
}

export interface LendingLoanReport {
  page: number;
  pageSize: number;
  rows: Array<{
    account: string;
    accruedThrough: string | null;
    borrowerId: string;
    borrowerName: string | null;
    borrowerPhone: string;
    classification: string | null;
    daysPastDue: number;
    disbursementDate: string | null;
    fee: number;
    feeCharged: number;
    interest: number;
    interestAccrued: number;
    loanId: string;
    loanNumber: string;
    maturityDate: string | null;
    overpayment: number;
    penalty: number;
    penaltyAccrued: number;
    principal: number;
    principalAmount: number;
    principalPaid: number;
    product: string;
    provider: string;
    providerId: string;
    standing: "CURRENT" | "OVERDUE" | "NPL" | "PAID_OFF" | "WRITTEN_OFF" | null;
    status: string;
    tax: number;
    totalOutstanding: number;
    writtenOff: number;
  }>;
  total: number;
  totals: {
    credit: number;
    fee: number;
    interest: number;
    loans: number;
    penalty: number;
    principal: number;
    principalAmount: number;
    tax: number;
    totalOutstanding: number;
  };
}

export interface LendingMaintenanceSummary {
  accrual: {
    failed: number;
    nplFlagged: number;
    posted: number;
    processed: number;
  } | null;
  branchesAsked: number | null;
  businessDate: string;
  disbursements: {
    attempted: number;
    bookedUnconfirmed: number;
    markedUnknown: number;
    paused: boolean;
    results: Record<string, number>;
  } | null;
  documentReminders: number | null;
  expiredPayments: number;
  overdueNotices: number | null;
  receiptsRemoved: number | null;
  reminders: number | null;
  skipped?: string;
}

export interface LendingNotificationLog {
  body: string;
  createdAt: string;
  entity: string | null;
  entityId: string | null;
  error: string | null;
  id: string;
  recipient: string;
  status: string;
  template: string;
}

export interface LendingNotificationSummary {
  counts: {
    FAILED: number;
    SENT: number;
    SKIPPED: number;
  };
  enabled: boolean;
  language: string;
  since: string;
  smsConfigured: boolean;
}

export interface LendingNotificationTemplate {
  active: boolean;
  bodyAm: string;
  bodyEn: string;
  code: string;
  defaultAm: string;
  defaultEn: string;
  name: string;
  placeholders: string[];
  trigger: string;
  updatedAt: string | null;
}

export interface LendingPaymentCallbackAnswer {
  httpStatus: number;
  message: string;
}

export interface LendingPaymentDate {
  earliest: string;
  latest: string;
  owed: number;
}

export interface LendingPaymentStatus {
  loanId: string;
  receiptNo: string | null;
  status: string;
}

export interface LendingPendingPayment {
  payment: {
    amount: number;
    currency: string;
    expiresAt: string;
    loanId: string;
    loanNumber: string;
    productName: string;
    providerName: string;
    startedAt: string;
    transactionId: string;
  } | null;
}

export interface LendingPortfolioRow {
  accruedThrough: string | null;
  activeLoans: number;
  cash: number | null;
  fee: number;
  interest: number;
  nplBorrowers: number;
  overduePrincipal: number;
  par1: number;
  par30: number;
  par90: number;
  penalty: number;
  principal: number;
  providerId: string;
  providerName: string;
  reserved: number | null;
  tax: number;
  totalOutstanding: number;
}

export interface LendingProduct {
  accrueInterestAfterMaturity: boolean;
  allowConcurrentLoans: boolean;
  code: string;
  cycleConfig: {
    cycles: number[];
    enabled: boolean;
    grades: {
      label: string;
      minScore: number;
      percents: number[];
    }[];
    lateSetsBack: boolean;
    metric: string;
  } | null;
  description: string;
  documentTypeIds: string[];
  durationDays: number;
  eligibilityFilter: Record<string, string> | null;
  eligibilityListId: string | null;
  id: string;
  installmentCount: number;
  interestBasis: string;
  interestType: string;
  interestValue: string;
  maxAmount: string;
  minAmount: string;
  name: string;
  penaltyRules: Array<{
    frequency: string;
    fromDay: number;
    toDay: number | null;
    type: string;
    value: string;
  }>;
  providerId: string;
  requiresReview: boolean;
  requiresScoring: boolean;
  serviceFeeType: string;
  serviceFeeValue: string;
  status: string;
  tiers: {
    maxAmount: string;
    maxScore: number;
    minScore: number;
  }[];
  updatedAt: string;
  version: number;
}

export interface LendingProductFormOptions {
  bankDocuments: Array<{
    askAboveAmount: string | null;
    name: string;
  }>;
  documentTypes: {
    id: string;
    kind: string;
    name: string;
    providerId: string;
    requiresExpiry: boolean;
    status: string;
  }[];
  lists: {
    entryCount: number;
    id: string;
    name: string;
    providerId: string;
  }[];
  providers: {
    id: string;
    name: string;
  }[];
}

export interface LendingProductListItem {
  accrueInterestAfterMaturity: boolean;
  allowConcurrentLoans: boolean;
  code: string;
  cycleConfig: {
    cycles: number[];
    enabled: boolean;
    grades: {
      label: string;
      minScore: number;
      percents: number[];
    }[];
    lateSetsBack: boolean;
    metric: string;
  } | null;
  description: string;
  documentTypeIds: string[];
  durationDays: number;
  eligibilityFilter: Record<string, string> | null;
  eligibilityListId: string | null;
  hasPenalties: boolean;
  id: string;
  installmentCount: number;
  interest: string;
  interestBasis: string;
  interestType: string;
  interestValue: string;
  loanCount: number;
  maxAmount: string;
  minAmount: string;
  name: string;
  openLoanCount: number;
  penaltyRules: Array<{
    frequency: string;
    fromDay: number;
    toDay: number | null;
    type: string;
    value: string;
  }>;
  provider: {
    colorHex: string;
    icon: string;
    name: string;
  } | null;
  providerId: string;
  requiresReview: boolean;
  requiresScoring: boolean;
  serviceFee: string;
  serviceFeeType: string;
  serviceFeeValue: string;
  status: string;
  tiers: {
    maxAmount: string;
    maxScore: number;
    minScore: number;
  }[];
  updatedAt: string;
  version: number;
}

export interface LendingProductPerformanceRow {
  activeLoans: number;
  disbursedAmount: number;
  disbursedLoans: number;
  paidOffLoans: number;
  par30: number;
  pastDueLoans: number;
  principalOutstanding: number;
  productId: string;
  productName: string;
  providerName: string;
  status: string;
  writtenOffLoans: number;
}

export interface LendingProvider {
  code: string;
  collectionAccountNo: string | null;
  colorHex: string;
  displayOrder: number;
  fundingAccountNo: string | null;
  icon: string;
  id: string;
  name: string;
  nplThresholdDays: number;
  reservedFunds: number;
  status: string;
  updatedAt: string;
  version: number;
}

export interface LendingProviderCredit {
  available: number;
  committed: number;
  currency: string;
  maxLimit: number;
  offers: Array<{
    available: number;
    ceiling: number;
    committed: number;
    description: string;
    documentsNeeded: number;
    documentsWaiting: number;
    durationDays: number;
    eligible: boolean;
    example: {
      amount: number;
      totalRepayable: number;
    } | null;
    feeRule: {
      type: string;
      value: string;
    };
    floor: number;
    id: string;
    installmentCount: number;
    interest: string;
    interestRule: {
      basis: string;
      type: string;
      value: string;
    };
    maxAmount: number;
    minAmount: number;
    name: string;
    penalties: string[];
    reason: string;
    reasonCode: "ELIGIBLE" | "PRODUCT_UNAVAILABLE" | "APPLICATIONS_PAUSED" | "DISBURSEMENTS_PAUSED" | "ACCOUNT_BLOCKED" | "SERIOUSLY_OVERDUE" | "WRITTEN_OFF_BEFORE" | "NOT_ON_LIST" | "TOO_MANY_OPEN" | "ALREADY_OPEN" | "APPLICATION_PENDING" | "AWAITING_DOCUMENTS" | "NOT_ALONGSIDE" | "EXCLUSIVE_OPEN" | "PROFILE_MISMATCH" | "LENDER_NOT_READY" | "BANK_CHECKING" | "BANK_UNAVAILABLE" | "SCORE_TOO_LOW" | "PRODUCT_UNAVAILABLE_NOW" | "CYCLE_LOCKED" | "LIMIT_REACHED" | "BELOW_MINIMUM";
    reasonParams: Record<string, string | number>;
    requiresReview: boolean;
    serviceFee: string;
  }>;
  providerId: string;
}

export interface LendingProviderDetail {
  funds: {
    available: number;
    cash: number;
    reserved: number;
  } | null;
  products: {
    code: string;
    id: string;
    name: string;
    status: string;
  }[];
  provider: {
    code: string;
    collectionAccountNo: string | null;
    colorHex: string;
    displayOrder: number;
    fundingAccountNo: string | null;
    icon: string;
    id: string;
    name: string;
    nplThresholdDays: number;
    reservedFunds: number;
    status: string;
    updatedAt: string;
    version: number;
  };
  terms: {
    content: string;
    id: string;
    isActive: boolean;
    publishedAt: string;
    version: number;
  }[];
}

export interface LendingProviderListItem {
  code: string;
  collectionAccountNo: string | null;
  colorHex: string;
  displayOrder: number;
  figures: {
    cash: number | null;
    loansReceivable: number | null;
    productCount: number;
  };
  fundingAccountNo: string | null;
  icon: string;
  id: string;
  name: string;
  nplThresholdDays: number;
  reservedFunds: number;
  status: string;
  updatedAt: string;
  version: number;
}

export interface LendingQuote {
  currency: string;
  disbursementDate: string;
  fee: number;
  interest: number;
  maturityDate: string;
  penaltyRules: Array<{
    frequency: string;
    fromDay: number;
    toDay: number | null;
    type: string;
    value: string;
  }>;
  principal: number;
  schedule: {
    amount: number;
    dueDate: string;
    number: number;
    principal: number;
  }[];
  taxOnFee: number;
  taxOnInterest: number;
  totalRepayable: number;
}

export interface LendingRegulatoryRegister {
  documentTypes: {
    id: string;
    name: string;
  }[];
  page: number;
  pageSize: number;
  rows: Array<{
    account: string;
    applicationAmount: number;
    approvedAmount: number;
    city: string;
    classification: string;
    creditScore: number | null;
    daysPastDue: number;
    disbursementDate: string;
    documents: Record<string, string>;
    durationDays: number | null;
    facility: "PERSONAL" | "WORKING_CAPITAL" | "BNPL" | "REVOLVING" | "MSME" | "OTHER";
    firstName: string;
    interestRate: string;
    lastName: string;
    loanCycle: number;
    loanId: string;
    loanNumber: string;
    maturityDate: string | null;
    middleName: string;
    monthlyIncome: number | null;
    occupation: string;
    outstanding: number;
    phoneNumber: string;
    product: string;
    provider: string;
    region: string;
    repaymentFrequency: string;
    serviceCharge: string;
    settlementDate: string | null;
    status: string;
  }>;
  total: number;
}

export interface LendingRepaymentEvidence {
  fileName: string;
  id: string;
  mimeType: string;
  sizeBytes: number;
}

export interface LendingRepaymentReport {
  page: number;
  pageSize: number;
  rows: Array<{
    account: string;
    amount: number;
    borrowerId: string;
    borrowerName: string | null;
    borrowerPhone: string;
    channel: string;
    collectionAccount: string | null;
    excess: number;
    externalReference: string | null;
    fee: number;
    id: string;
    interest: number;
    loanId: string;
    loanNumber: string;
    loanStatus: string;
    maturityDate: string | null;
    penalty: number;
    principal: number;
    product: string;
    provider: string;
    receiptNo: string;
    receivedAt: string;
    reversalReason: string | null;
    reversedAt: string | null;
    source: string | null;
    status: string;
    tax: number;
    valueDate: string;
  }>;
  total: number;
  totals: {
    amount: number;
    excess: number;
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    receipts: number;
    reversed: {
      amount: number;
      receipts: number;
    };
    tax: number;
  };
}

export interface LendingRepaymentRow {
  amount: number;
  at: string;
  channel: string;
  creditAccount: string | null;
  id: string;
  loan: {
    borrower: {
      fullName: string | null;
      phoneNumber: string;
    };
    id: string;
    loanNumber: string;
    providerName: string;
  };
  note: string | null;
  portions: {
    excess: number;
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    tax: number;
  } | null;
  receiptNo: string | null;
  reference: string | null;
  status: string;
  valueDate: string;
}

export interface LendingRepaymentStarted {
  expiresAt: string | null;
  paymentToken: string | null;
  receiptNo: string | null;
  status: string;
  transactionId: string;
}

export interface LendingRepaymentTotals {
  failedCount: number;
  posted: number;
  repaymentCount: number;
}

export interface LendingReportAging {
  buckets: {
    bucket: string;
    loans: number;
    principal: number;
    totalOutstanding: number;
  }[];
  classification: {
    classes: {
      DOUBTFUL: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      LOSS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      PASS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SPECIAL_MENTION: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SUBSTANDARD: {
        loans: number;
        outstanding: number;
        principal: number;
      };
    };
    providerId: string;
    providerName: string;
    total: {
      loans: number;
      outstanding: number;
      principal: number;
    };
  }[];
  total: {
    classes: {
      DOUBTFUL: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      LOSS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      PASS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SPECIAL_MENTION: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SUBSTANDARD: {
        loans: number;
        outstanding: number;
        principal: number;
      };
    };
    total: {
      loans: number;
      outstanding: number;
      principal: number;
    };
  };
}

export interface LendingReportCollections {
  byChannel: Record<string, {
    amount: number;
    receipts: number;
  }>;
  rows: {
    amount: number;
    date: string;
    excess: number;
    fee: number;
    interest: number;
    outstandingLoans: number;
    outstandingPrincipal: number;
    penalty: number;
    principal: number;
    providerId: string;
    providerName: string;
    receipts: number;
    tax: number;
  }[];
  total: {
    amount: number;
    excess: number;
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    receipts: number;
    tax: number;
  };
}

export interface LendingReportOptions {
  branches: Array<{
    active: boolean;
    code: string;
    district: string | null;
    name: string;
  }>;
  businessDate: string;
  districts: {
    code: string;
    name: string;
  }[];
  everyBranch: boolean;
  firstDay: string | null;
  providers: {
    id: string;
    name: string;
  }[];
}

export interface LendingReportOverview {
  accruedThrough: string | null;
  book: {
    npl: {
      amount: number;
      loans: number;
      principal: number;
    };
    outstanding: {
      amount: number;
      loans: number;
      principal: number;
    };
    overdue: {
      amount: number;
      loans: number;
      principal: number;
    };
  };
  classification: {
    classes: {
      DOUBTFUL: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      LOSS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      PASS: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SPECIAL_MENTION: {
        loans: number;
        outstanding: number;
        principal: number;
      };
      SUBSTANDARD: {
        loans: number;
        outstanding: number;
        principal: number;
      };
    };
    total: {
      loans: number;
      outstanding: number;
      principal: number;
    };
  };
  collected: {
    amount: number;
    excess: number;
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    receipts: number;
    tax: number;
  };
  disbursed: {
    amount: number;
    borrowers: number;
    loans: number;
  };
  granularity: "day" | "month";
  trend: {
    collected: number;
    disbursed: number;
    period: string;
  }[];
}

export interface LendingReportProvider {
  id: string;
  name: string;
}

export interface LendingReportSummary {
  accruedThrough: string | null;
  book: {
    npl: {
      amount: number;
      loans: number;
      principal: number;
    };
    outstanding: {
      amount: number;
      loans: number;
      principal: number;
    };
    overdue: {
      amount: number;
      loans: number;
      principal: number;
    };
  };
  collected: {
    amount: number;
    excess: number;
    fee: number;
    interest: number;
    penalty: number;
    principal: number;
    receipts: number;
    tax: number;
  };
  disbursed: {
    amount: number;
    borrowers: number;
    loans: number;
  };
}

export interface LendingSampleColumns {
  columns: {
    isIdentifier: boolean;
    name: string;
    options?: string[];
    seen: string[];
    type: string;
  }[];
  sampledRows: number;
}

export interface LendingScorePreview {
  breakdown: Array<{
    matchedRule: string | null;
    parameter: string;
    points: number;
    weight: number;
  }>;
  maxPossible: number;
  total: number;
  values: Record<string, unknown>;
}

export interface LendingSmsCampaign {
  approvedAt: string | null;
  approvedBy: string | null;
  audience: {
    days: number | null;
    group: "ALL" | "NEVER_BORROWED" | "OPEN_LOAN" | "DUE_SOON" | "OVERDUE" | "PAID_OFF";
    productId: string | null;
  };
  bodyAm: string;
  bodyEn: string;
  completedAt: string | null;
  counts: {
    FAILED: number;
    QUEUED: number;
    SENDING: number;
    SENT: number;
    SKIPPED: number;
    UNKNOWN: number;
  };
  createdAt: string;
  createdBy: string;
  id: string;
  name: string;
  pendingApprovalId: string | null;
  providerId: string | null;
  providerName: string | null;
  purpose: "NOTICE" | "OFFER";
  startOn: string;
  status: "DRAFT" | "SENDING" | "PAUSED" | "COMPLETED" | "CANCELLED";
  version: number;
}

export interface LendingSmsCampaignCreated {
  id: string;
}

export interface LendingSmsCampaignPreview {
  amharic: {
    chars: number;
    parts: number;
    unicode: boolean;
  };
  dailyLimit: number;
  days: number;
  english: {
    chars: number;
    parts: number;
    unicode: boolean;
  };
  language: "en" | "am";
  optedOut: number;
  recipients: number;
  sample: Array<{
    message: string;
    name: string | null;
    phone: string;
  }>;
  smsConfigured: boolean;
}

export interface LendingSmsCampaignRecipient {
  borrowerId: string;
  error: string | null;
  fullName: string | null;
  id: string;
  phoneNumber: string;
  sentAt: string | null;
  status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "UNKNOWN";
}

export interface LendingStaffEmailLog {
  body: string;
  createdAt: string;
  entity: string | null;
  entityId: string | null;
  error: string | null;
  id: string;
  recipient: string;
  recipientName: string | null;
  status: string;
  subject: string;
  template: string;
}

export interface LendingStaffEmailSummary {
  counts: {
    FAILED: number;
    SENT: number;
    SKIPPED: number;
  };
  emailConfigured: boolean;
  serverAddress: string;
  since: string;
}

export interface LendingStaffEmailTemplate {
  active: boolean;
  body: string;
  code: string;
  defaultBody: string;
  defaultSubject: string;
  name: string;
  placeholders: string[];
  recipients: string;
  subject: string;
  trigger: string;
  updatedAt: string | null;
}

export interface LendingStaffScope {
  providerId: string | null;
  providerName: string | null;
  units: Array<{
    code: string;
    kind: "BRANCH" | "DISTRICT";
    name: string | null;
  }>;
  userId: string;
}

export interface LendingStaffUnits {
  branches: Array<{
    active: boolean;
    code: string;
    district: string | null;
    name: string;
  }>;
  districts: {
    code: string;
    name: string;
  }[];
  providers: {
    id: string;
    name: string;
  }[];
}

export interface LendingTax {
  appliesToFee: boolean;
  appliesToInterest: boolean;
  appliesToPenalty: boolean;
  id: string;
  name: string;
  ratePercent: string;
  status: string;
  updatedAt: string;
  version: number;
}

export interface LendingTrialBalanceRow {
  accountId: string;
  code: string;
  credit: number;
  debit: number;
  name: string;
  type: string;
}

export interface LendingUnbookedPayment {
  amount: number;
  failureCode: string | null;
  failureReason: string | null;
  gatewayReference: string | null;
  id: string;
  loan: {
    borrower: {
      fullName: string | null;
      phoneNumber: string;
    };
    id: string;
    loanNumber: string;
    providerName: string;
    status: string;
  };
  reportedAmount: number | null;
  startedAt: string;
  startedOn: string;
  status: string;
  transactionId: string;
}

export interface LendingUploadPart {
  index: number;
  parts: number;
}

export interface LendingUploadStarted {
  expiresAt: string;
  partBytes: number;
  parts: number;
  uploadId: string;
}

export interface LookupOption {
  active: boolean;
  attributes: Record<string, string | number | boolean | null | null>;
  code: string;
  description: string | null;
  label: string;
  parentCode: string | null;
}

export interface Notification {
  archived: boolean;
  body: string;
  category: string;
  createdAt: string;
  id: string;
  link: string | null;
  params: Record<string, string | number | null | null> | null;
  read: boolean;
  readAt: string | null;
  senderName: string | null;
  severity: "INFO" | "SUCCESS" | "WARNING" | "CRITICAL";
  starred: boolean;
  template: string;
  threadKey: string | null;
  title: string;
  trashed: boolean;
}

export interface NotificationPreference {
  category: "APPROVAL" | "SECURITY" | "SYSTEM" | "ANNOUNCEMENT";
  email: boolean;
  inApp: boolean;
  inAppLocked: boolean;
}

export interface NotificationSummary {
  archived: number;
  categories: Record<string, {
    total: number;
    unread: number;
  }>;
  inbox: number;
  latest: Array<{
    archived: boolean;
    body: string;
    category: string;
    createdAt: string;
    id: string;
    link: string | null;
    params: Record<string, string | number | null | null> | null;
    read: boolean;
    readAt: string | null;
    senderName: string | null;
    severity: "INFO" | "SUCCESS" | "WARNING" | "CRITICAL";
    starred: boolean;
    template: string;
    threadKey: string | null;
    title: string;
    trashed: boolean;
  }>;
  starred: number;
  trash: number;
  unread: number;
}

export interface OptionSourceInfo {
  key: string;
  requiresVariant: boolean;
}

export interface PasswordPolicy {
  disallowCommon: boolean;
  disallowPersonalInfo: boolean;
  expiryWarningDays: number;
  historyCount: number;
  maxAgeDays: number;
  maxLength: number;
  minAgeHours: number;
  minLength: number;
  requireDigit: boolean;
  requireLowercase: boolean;
  requireSymbol: boolean;
  requireUppercase: boolean;
}

export interface PasswordResetLink {
  usable: boolean;
}

export interface PermissionDefinition {
  code: string;
  description: string | null;
}

export interface PersonalActivityEntry {
  action: string;
  actorUsername: string | null;
  byOther: boolean;
  category: string;
  changedFields: string[];
  errorCode: string | null;
  id: string;
  ipAddress: string | null;
  occurredAt: string;
  outcome: "SUCCESS" | "FAILURE" | "DENIED";
  resourceType: string | null;
  userAgent: string | null;
}

export interface PersonalActivityPage {
  items: Array<{
    action: string;
    actorUsername: string | null;
    byOther: boolean;
    category: string;
    changedFields: string[];
    errorCode: string | null;
    id: string;
    ipAddress: string | null;
    occurredAt: string;
    outcome: "SUCCESS" | "FAILURE" | "DENIED";
    resourceType: string | null;
    userAgent: string | null;
  }>;
  nextCursor: string | null;
}

export interface PersonalActivitySummary {
  changes: number;
  days: number;
  devices: number;
  failedSignIns: number;
  lastFailedSignInAt: string | null;
  signIns: number;
}

export interface PublicSettings {
  values: Record<string, string | number | boolean | null | null>;
}

export interface RecordOption {
  description: string | null;
  disabled: boolean;
  group: string | null;
  hint: string | null;
  label: string;
  value: string;
}

export interface ReferenceDataImport {
  created: number;
  failed: number;
  results: Array<{
    error?: {
      code: string;
      details?: {
        field: string;
        message: string;
      }[];
      message: string;
    };
    id?: string;
    index: number;
    status: "created" | "failed";
  }>;
  total: number;
}

export interface ReferenceDataItem {
  active: boolean;
  attributes: Record<string, string | number | boolean | null | null>;
  code: string;
  createdAt: string;
  description: string | null;
  effective: boolean;
  id: string;
  label: string;
  labels: Record<string, string>;
  parentCode: string | null;
  sortOrder: number;
  typeCode: string;
  updatedAt: string;
  validFrom: string | null;
  validTo: string | null;
  version: number;
}

export interface ReferenceDataType {
  activeCount: number;
  attributes: Array<{
    key: string;
    label: string;
    options?: string[];
    required: boolean;
    type: "text" | "number" | "boolean" | "date" | "select";
  }>;
  code: string;
  createdAt: string;
  description: string | null;
  id: string;
  isSystem: boolean;
  itemCount: number;
  name: string;
  parentTypeCode: string | null;
  updatedAt: string;
  version: number;
}

export interface RetentionRun {
  dryRun: boolean;
  finishedAt: string | null;
  id: string;
  results: Array<{
    archived: number;
    archiveRef: string | null;
    cutoff: string;
    dataset: string;
    error: string | null;
    matched: number;
    notes: string | null;
    policy: string;
    purged: number;
    retentionDays: number;
  }>;
  startedAt: string;
  status: "RUNNING" | "SUCCEEDED" | "FAILED";
  trigger: "SCHEDULED" | "MANUAL";
  triggeredBy: string | null;
}

export interface Role {
  code: string;
  createdAt: string;
  description: string | null;
  id: string;
  isSystem: boolean;
  name: string;
  permissions: string[];
  updatedAt: string;
  userCount: number;
  version: number;
}

export interface SentDocument {
  filename: string;
  size: number;
  subject: string;
  to: string;
}

export interface SettingDefinition {
  default: string | number | boolean | null | null;
  description: string | null;
  group: string;
  key: string;
  label: string;
  max: number | null;
  min: number | null;
  options: string[] | null;
  required: boolean;
  sensitive: boolean;
  type: "string" | "text" | "number" | "boolean" | "select" | "email" | "url" | "color" | "image";
  unit: string | null;
}

export interface Settings {
  definitions: Array<{
    default: string | number | boolean | null | null;
    description: string | null;
    group: string;
    key: string;
    label: string;
    max: number | null;
    min: number | null;
    options: string[] | null;
    required: boolean;
    sensitive: boolean;
    type: "string" | "text" | "number" | "boolean" | "select" | "email" | "url" | "color" | "image";
    unit: string | null;
  }>;
  groups: string[];
  values: Record<string, string | number | boolean | null | null>;
}

export interface User {
  branchCode: string | null;
  createdAt: string;
  deletedAt: string | null;
  email: string;
  fullName: string;
  id: string;
  lastLoginAt: string | null;
  mfaEnabled: boolean;
  phoneNumber: string | null;
  roles: string[];
  status: "ACTIVE" | "LOCKED" | "DISABLED" | "PENDING_ACTIVATION";
  updatedAt: string;
  username: string;
  version: number;
}

export interface UserProfile {
  branchCode: string | null;
  createdAt: string;
  deletedAt: string | null;
  email: string;
  fullName: string;
  id: string;
  lastLoginAt: string | null;
  mfaEnabled: boolean;
  mfaMethod: string | null;
  mfaRequired: boolean;
  passwordChangedAt: string | null;
  passwordExpiresAt: string | null;
  permissions: string[];
  phoneNumber: string | null;
  roles: string[];
  status: "ACTIVE" | "LOCKED" | "DISABLED" | "PENDING_ACTIVATION";
  updatedAt: string;
  username: string;
  version: number;
}

/** Named DTO schemas by name: ApiSchemas['Role']. */
export interface ApiSchemas {
  ApprovalPolicyEntry: ApprovalPolicyEntry;
  ApprovalPresentation: ApprovalPresentation;
  ApprovalRequest: ApprovalRequest;
  ApprovalSummary: ApprovalSummary;
  ApprovalTicket: ApprovalTicket;
  AuditActivity: AuditActivity;
  AuditChange: AuditChange;
  AuditCheckpoint: AuditCheckpoint;
  AuditFacets: AuditFacets;
  AuditIntegrityReport: AuditIntegrityReport;
  AuditLog: AuditLog;
  ComplianceOverview: ComplianceOverview;
  DocumentFile: DocumentFile;
  DocumentSource: DocumentSource;
  ErrorCode: ErrorCode;
  LendingAccountingOverview: LendingAccountingOverview;
  LendingAccountsRefreshed: LendingAccountsRefreshed;
  LendingAccrualRun: LendingAccrualRun;
  LendingApplicationApproved: LendingApplicationApproved;
  LendingApplicationDetail: LendingApplicationDetail;
  LendingApplicationListItem: LendingApplicationListItem;
  LendingApplicationSubmitted: LendingApplicationSubmitted;
  LendingBorrowerAccount: LendingBorrowerAccount;
  LendingBorrowerAgingRow: LendingBorrowerAgingRow;
  LendingBorrowerApplication: LendingBorrowerApplication;
  LendingBorrowerDetail: LendingBorrowerDetail;
  LendingBorrowerDocument: LendingBorrowerDocument;
  LendingBorrowerDocumentDetail: LendingBorrowerDocumentDetail;
  LendingBorrowerDocumentItem: LendingBorrowerDocumentItem;
  LendingBorrowerEligibility: LendingBorrowerEligibility;
  LendingBorrowerHome: LendingBorrowerHome;
  LendingBorrowerListItem: LendingBorrowerListItem;
  LendingBorrowerLoan: LendingBorrowerLoan;
  LendingBorrowerLoanDetail: LendingBorrowerLoanDetail;
  LendingBorrowerMe: LendingBorrowerMe;
  LendingBorrowerOffers: LendingBorrowerOffers;
  LendingBorrowerProduct: LendingBorrowerProduct;
  LendingBorrowerProfile: LendingBorrowerProfile;
  LendingBorrowerSignIn: LendingBorrowerSignIn;
  LendingBranding: LendingBranding;
  LendingCollectionPosition: LendingCollectionPosition;
  LendingCollectionTransfer: LendingCollectionTransfer;
  LendingCreditScoring: LendingCreditScoring;
  LendingDashboard: LendingDashboard;
  LendingDataSet: LendingDataSet;
  LendingDataUploadResult: LendingDataUploadResult;
  LendingDisbursementCounts: LendingDisbursementCounts;
  LendingDisbursementQueueRun: LendingDisbursementQueueRun;
  LendingDisbursementReport: LendingDisbursementReport;
  LendingDisbursementRow: LendingDisbursementRow;
  LendingDocumentSubmitted: LendingDocumentSubmitted;
  LendingDocumentType: LendingDocumentType;
  LendingEligibility: LendingEligibility;
  LendingEligibilityList: LendingEligibilityList;
  LendingFile: LendingFile;
  LendingFundUtilizationRow: LendingFundUtilizationRow;
  LendingGeneralLedger: LendingGeneralLedger;
  LendingIncomeRow: LendingIncomeRow;
  LendingJournal: LendingJournal;
  LendingLedgerAccount: LendingLedgerAccount;
  LendingLedgerCheck: LendingLedgerCheck;
  LendingLedgerProvider: LendingLedgerProvider;
  LendingListImport: LendingListImport;
  LendingLoanDetail: LendingLoanDetail;
  LendingLoanListItem: LendingLoanListItem;
  LendingLoanReport: LendingLoanReport;
  LendingMaintenanceSummary: LendingMaintenanceSummary;
  LendingNotificationLog: LendingNotificationLog;
  LendingNotificationSummary: LendingNotificationSummary;
  LendingNotificationTemplate: LendingNotificationTemplate;
  LendingPaymentCallbackAnswer: LendingPaymentCallbackAnswer;
  LendingPaymentDate: LendingPaymentDate;
  LendingPaymentStatus: LendingPaymentStatus;
  LendingPendingPayment: LendingPendingPayment;
  LendingPortfolioRow: LendingPortfolioRow;
  LendingProduct: LendingProduct;
  LendingProductFormOptions: LendingProductFormOptions;
  LendingProductListItem: LendingProductListItem;
  LendingProductPerformanceRow: LendingProductPerformanceRow;
  LendingProvider: LendingProvider;
  LendingProviderCredit: LendingProviderCredit;
  LendingProviderDetail: LendingProviderDetail;
  LendingProviderListItem: LendingProviderListItem;
  LendingQuote: LendingQuote;
  LendingRegulatoryRegister: LendingRegulatoryRegister;
  LendingRepaymentEvidence: LendingRepaymentEvidence;
  LendingRepaymentReport: LendingRepaymentReport;
  LendingRepaymentRow: LendingRepaymentRow;
  LendingRepaymentStarted: LendingRepaymentStarted;
  LendingRepaymentTotals: LendingRepaymentTotals;
  LendingReportAging: LendingReportAging;
  LendingReportCollections: LendingReportCollections;
  LendingReportOptions: LendingReportOptions;
  LendingReportOverview: LendingReportOverview;
  LendingReportProvider: LendingReportProvider;
  LendingReportSummary: LendingReportSummary;
  LendingSampleColumns: LendingSampleColumns;
  LendingScorePreview: LendingScorePreview;
  LendingSmsCampaign: LendingSmsCampaign;
  LendingSmsCampaignCreated: LendingSmsCampaignCreated;
  LendingSmsCampaignPreview: LendingSmsCampaignPreview;
  LendingSmsCampaignRecipient: LendingSmsCampaignRecipient;
  LendingStaffEmailLog: LendingStaffEmailLog;
  LendingStaffEmailSummary: LendingStaffEmailSummary;
  LendingStaffEmailTemplate: LendingStaffEmailTemplate;
  LendingStaffScope: LendingStaffScope;
  LendingStaffUnits: LendingStaffUnits;
  LendingTax: LendingTax;
  LendingTrialBalanceRow: LendingTrialBalanceRow;
  LendingUnbookedPayment: LendingUnbookedPayment;
  LendingUploadPart: LendingUploadPart;
  LendingUploadStarted: LendingUploadStarted;
  LookupOption: LookupOption;
  Notification: Notification;
  NotificationPreference: NotificationPreference;
  NotificationSummary: NotificationSummary;
  OptionSourceInfo: OptionSourceInfo;
  PasswordPolicy: PasswordPolicy;
  PasswordResetLink: PasswordResetLink;
  PermissionDefinition: PermissionDefinition;
  PersonalActivityEntry: PersonalActivityEntry;
  PersonalActivityPage: PersonalActivityPage;
  PersonalActivitySummary: PersonalActivitySummary;
  PublicSettings: PublicSettings;
  RecordOption: RecordOption;
  ReferenceDataImport: ReferenceDataImport;
  ReferenceDataItem: ReferenceDataItem;
  ReferenceDataType: ReferenceDataType;
  RetentionRun: RetentionRun;
  Role: Role;
  SentDocument: SentDocument;
  SettingDefinition: SettingDefinition;
  Settings: Settings;
  User: User;
  UserProfile: UserProfile;
}

/** Every backend endpoint: "<METHOD> <path>" → params, query, body and response data. */
export interface ApiOperations {
  "GET /account/activity": {
    /** My recent activity: sign-ins, changes, security events */
    params: never;
    query: never;
    body: never;
    data: PersonalActivityPage;
    paginated: false;
  };
  "GET /account/activity/summary": {
    /** My activity figures for the last 30 days */
    params: never;
    query: never;
    body: never;
    data: PersonalActivitySummary;
    paginated: false;
  };
  "POST /account/mfa/disable": {
    /** Disable two-step verification (requires password) */
    params: never;
    query: never;
    body: {
      password: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /account/mfa/totp/confirm": {
    /** Confirm authenticator-app enrolment with a code */
    params: never;
    query: never;
    body: {
      code: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /account/mfa/totp/setup": {
    /** Start authenticator-app enrolment (returns secret + otpauth URI) */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /account/password": {
    /** Change my password (ends my other sessions) */
    params: never;
    query: never;
    body: {
      currentPassword: string;
      newPassword: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /account/sessions": {
    /** My active sessions (devices) */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "DELETE /account/sessions/{id}": {
    /** Sign out one of my other sessions */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /account/sessions/revoke-others": {
    /** Sign out everywhere else */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /approvals": {
    /** Approval requests: inbox (to decide), mine (submitted), history (decided by me), all */
    params: never;
    query: never;
    body: never;
    data: ApprovalRequest[];
    paginated: true;
  };
  "GET /approvals/{id}": {
    /** An approval request with its before/after diff */
    params: { id: string };
    query: never;
    body: never;
    data: ApprovalRequest;
    paginated: false;
  };
  "POST /approvals/{id}/approve": {
    /** Approve (checker ≠ maker); the change is applied immediately */
    params: { id: string };
    query: never;
    body: {
      comment?: string | null;
    };
    data: ApprovalRequest;
    paginated: false;
  };
  "POST /approvals/{id}/cancel": {
    /** Withdraw my pending request */
    params: { id: string };
    query: never;
    body: never;
    data: ApprovalRequest;
    paginated: false;
  };
  "POST /approvals/{id}/reject": {
    /** Reject with a reason (checker ≠ maker) */
    params: { id: string };
    query: never;
    body: {
      comment: string;
    };
    data: ApprovalRequest;
    paginated: false;
  };
  "GET /approvals/pending": {
    /** Pending requests for the given records (resource id → approval id), for screens that list records of that type */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /approvals/policy": {
    /** Which actions require a checker (and who may decide them) */
    params: never;
    query: never;
    body: never;
    data: ApprovalPolicyEntry[];
    paginated: false;
  };
  "GET /approvals/summary": {
    /** Counters: waiting for me, and my own pending requests */
    params: never;
    query: never;
    body: never;
    data: ApprovalSummary;
    paginated: false;
  };
  "GET /audit-logs": {
    /** List audit records (paginated, filterable, searchable) */
    params: never;
    query: { page?: string; pageSize?: string; sort?: string; search?: string; "filter[id]"?: string; "filter[seq]"?: string; "filter[action]"?: string; "filter[actorUsername]"?: string; "filter[ipAddress]"?: string; "filter[category]"?: string; "filter[outcome]"?: string; "filter[actorId]"?: string; "filter[resourceType]"?: string; "filter[resourceId]"?: string; "filter[correlationId]"?: string; "filter[occurredAt]"?: string };
    body: never;
    data: AuditLog[];
    paginated: true;
  };
  "GET /audit-logs/{id}": {
    /** Get one audit record with its changes and chain link */
    params: { id: string };
    query: never;
    body: never;
    data: AuditLog;
    paginated: false;
  };
  "GET /audit-logs/activity": {
    /** Activity summary for a time window (totals, failures, top actions) */
    params: never;
    query: never;
    body: never;
    data: AuditActivity;
    paginated: false;
  };
  "GET /audit-logs/facets": {
    /** Recorded actions and resource types (for filter pickers) */
    params: never;
    query: never;
    body: never;
    data: AuditFacets;
    paginated: false;
  };
  "POST /auth/login": {
    /** Credential login → tokens or MFA challenge */
    params: never;
    query: never;
    body: {
      password: string;
      username: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/logout": {
    /** End the current session (or all sessions) */
    params: never;
    query: never;
    body: {
      allSessions?: boolean;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /auth/me": {
    /** Current user with roles and effective permissions */
    params: never;
    query: never;
    body: never;
    data: UserProfile;
    paginated: false;
  };
  "POST /auth/mfa/verify": {
    /** Complete an MFA challenge (TOTP / SMS) */
    params: never;
    query: never;
    body: {
      challengeId: string;
      code: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /auth/password-policy": {
    /** Password rules (drives the live checklist in password forms) */
    params: never;
    query: never;
    body: never;
    data: PasswordPolicy;
    paginated: false;
  };
  "POST /auth/password/change": {
    /** Set a new password when sign-in requires it (expired or temporary password) */
    params: never;
    query: never;
    body: {
      changeToken: string;
      newPassword: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/password/forgot": {
    /** E-mail a password reset link (same answer whether or not the account exists) */
    params: never;
    query: never;
    body: {
      identifier: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/password/reset": {
    /** Set a new password with an e-mailed reset link */
    params: never;
    query: never;
    body: {
      newPassword: string;
      token: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/password/reset/check": {
    /** Whether a reset link still works (changes nothing; the token stays out of the URL) */
    params: never;
    query: never;
    body: {
      token: string;
    };
    data: PasswordResetLink;
    paginated: false;
  };
  "GET /auth/session": {
    /** Validate and describe the current session */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/token/exchange": {
    /** Exchange an external OIDC ID token for an AppCore session */
    params: never;
    query: never;
    body: {
      provider: string;
      token: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /auth/token/refresh": {
    /** Rotate the refresh token and issue a new access token */
    params: never;
    query: never;
    body: {
      refreshToken: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /compliance/audit/anchor": {
    /** Record the current chain head as an anchor */
    params: never;
    query: never;
    body: never;
    data: AuditCheckpoint;
    paginated: false;
  };
  "GET /compliance/audit/checkpoints": {
    /** Recent chain anchors and purge checkpoints */
    params: never;
    query: never;
    body: never;
    data: AuditCheckpoint[];
    paginated: false;
  };
  "POST /compliance/audit/verify": {
    /** Recompute the audit hash chain and check anchors */
    params: never;
    query: never;
    body: never;
    data: AuditIntegrityReport;
    paginated: false;
  };
  "POST /compliance/jobs/{name}/run": {
    /** Run a background job now */
    params: { name: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /compliance/overview": {
    /** Effective security, retention and audit-chain status */
    params: never;
    query: never;
    body: never;
    data: ComplianceOverview;
    paginated: false;
  };
  "GET /compliance/retention/preview": {
    /** Records each policy would remove now (no changes) */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /compliance/retention/run": {
    /** Run every retention policy now (optionally as a dry run) */
    params: never;
    query: never;
    body: {
      dryRun?: boolean;
    };
    data: RetentionRun;
    paginated: false;
  };
  "GET /compliance/retention/runs": {
    /** Retention run history */
    params: never;
    query: never;
    body: never;
    data: RetentionRun[];
    paginated: true;
  };
  "GET /documents": {
    /** Record types the caller may print */
    params: never;
    query: never;
    body: never;
    data: DocumentSource[];
    paginated: true;
  };
  "GET /documents/{source}/{id}/pdf": {
    /** A record as a PDF document */
    params: { source: string; id: string };
    query: never;
    body: never;
    data: DocumentFile;
    paginated: false;
  };
  "POST /documents/{source}/{id}/send": {
    /** E-mail a record as a PDF attachment (needs documents:send) */
    params: { source: string; id: string };
    query: never;
    body: {
      message?: string;
      subject?: string;
      to: string;
      toName?: string;
    };
    data: SentDocument;
    paginated: false;
  };
  "GET /lending/accounting/accounts": {
    /** Chart of accounts with balances */
    params: never;
    query: never;
    body: never;
    data: LendingLedgerAccount[];
    paginated: false;
  };
  "GET /lending/accounting/accounts/{id}/ledger": {
    /** General ledger of one account */
    params: { id: string };
    query: never;
    body: never;
    data: LendingGeneralLedger;
    paginated: false;
  };
  "GET /lending/accounting/accounts/{id}/ledger/export": {
    /** General ledger of one account as CSV or Excel */
    params: { id: string };
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "POST /lending/accounting/accruals": {
    /** Accrue every active loan to today (platform finance staff) */
    params: never;
    query: never;
    body: never;
    data: LendingAccrualRun;
    paginated: false;
  };
  "POST /lending/accounting/capital": {
    /** Request a capital injection or withdrawal (always needs approval) */
    params: never;
    query: never;
    body: {
      amount: string | number;
      direction: "INJECT" | "WITHDRAW";
      note?: string;
      providerId: string;
      reference: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/accounting/journals": {
    /** Journals in a date range (paginated) */
    params: never;
    query: never;
    body: never;
    data: LendingJournal[];
    paginated: true;
  };
  "GET /lending/accounting/overview": {
    /** Fund position and tax payable of a provider */
    params: never;
    query: never;
    body: never;
    data: LendingAccountingOverview;
    paginated: false;
  };
  "GET /lending/accounting/providers": {
    /** Providers whose books the caller may see */
    params: never;
    query: never;
    body: never;
    data: LendingLedgerProvider[];
    paginated: false;
  };
  "POST /lending/accounting/tax-remittances": {
    /** Request a tax remittance (always needs approval) */
    params: never;
    query: never;
    body: {
      amount: string | number;
      providerId: string;
      reference: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/accounting/transfers": {
    /** The register of transfers (paginated) */
    params: never;
    query: never;
    body: never;
    data: LendingCollectionTransfer[];
    paginated: true;
  };
  "POST /lending/accounting/transfers": {
    /** Record a transfer made at the bank (always needs approval) */
    params: never;
    query: never;
    body: {
      amount: string | number;
      component: "INTEREST" | "FEE" | "PENALTY" | "TAX";
      fromAccount: string;
      note?: string;
      providerId: string;
      reference: string;
      toAccount: string;
      transferredOn: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/accounting/transfers/{id}/reverse": {
    /** Reverse a transfer recorded by mistake (always needs approval) */
    params: { id: string };
    query: never;
    body: {
      reason: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/accounting/transfers/export": {
    /** The register as CSV or Excel (audited) */
    params: never;
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/accounting/transfers/positions": {
    /** What is collected and can be transferred, per kind (the ledger balance) */
    params: never;
    query: never;
    body: never;
    data: LendingCollectionPosition[];
    paginated: false;
  };
  "GET /lending/accounting/trial-balance": {
    /** Trial balance as of a day */
    params: never;
    query: never;
    body: never;
    data: LendingTrialBalanceRow[];
    paginated: false;
  };
  "GET /lending/accounting/trial-balance/export": {
    /** Trial balance as CSV or Excel */
    params: never;
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/accounting/verification": {
    /** Ledger self-verification (balances, sub-ledger) */
    params: never;
    query: never;
    body: never;
    data: LendingLedgerCheck[];
    paginated: false;
  };
  "GET /lending/app/accounts": {
    /** The borrower's verified bank accounts */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerAccount[];
    paginated: false;
  };
  "POST /lending/app/accounts/chosen": {
    /** Choose the account loans are paid into and credit scoring reads (one of the verified accounts) */
    params: never;
    query: never;
    body: {
      accountNumber: string;
    };
    data: LendingBorrowerAccount[];
    paginated: false;
  };
  "PUT /lending/app/accounts/chosen": {
    /** Choose the account loans are paid into (as POST /accounts/chosen) */
    params: never;
    query: never;
    body: {
      accountNumber: string;
    };
    data: LendingBorrowerAccount[];
    paginated: false;
  };
  "POST /lending/app/accounts/refresh": {
    /** Reload the borrower's accounts from core banking, by the session's phone number */
    params: never;
    query: never;
    body: never;
    data: LendingAccountsRefreshed;
    paginated: false;
  };
  "GET /lending/app/applications": {
    /** The borrower's applications, newest first */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerApplication[];
    paginated: false;
  };
  "POST /lending/app/applications": {
    /** Apply: disburses at once, waits for review when the product asks, or waits for documents still being checked */
    params: never;
    query: never;
    body: {
      acceptedTermsId?: string | null;
      accountNumber: string;
      amount: string | number;
      productId: string;
    };
    data: LendingApplicationSubmitted;
    paginated: false;
  };
  "GET /lending/app/applications/{id}": {
    /** One application, with the documents the decision relied on */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerApplication;
    paginated: false;
  };
  "DELETE /lending/app/applications/{id}": {
    /** Withdraw an application (as POST /applications/{id}/withdraw) */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/app/applications/{id}/withdraw": {
    /** Withdraw an application still waiting for review or for documents */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/app/auth/connect": {
    /** Exchange a super-app token for a borrower session (the session comes back in meta.borrowerSession) */
    params: never;
    query: never;
    body: {
      superAppToken?: string;
    };
    data: LendingBorrowerSignIn;
    paginated: false;
  };
  "POST /lending/app/auth/logout": {
    /** End the borrower session, at once (the BFF drops its cookie) */
    params: never;
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/app/auth/test-login": {
    /** Development sign-in by phone number (ALLOW_TEST_LOGIN; never in production) */
    params: never;
    query: never;
    body: {
      fullName?: string;
      phone: string;
    };
    data: LendingBorrowerSignIn;
    paginated: false;
  };
  "GET /lending/app/branding": {
    /** Platform name, logo, support phone; whether test sign-in is on */
    params: never;
    query: never;
    body: never;
    data: LendingBranding;
    paginated: false;
  };
  "GET /lending/app/documents": {
    /** The borrower's documents: the bank's, and any a lender asked for */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerDocumentItem[];
    paginated: false;
  };
  "POST /lending/app/documents": {
    /** Provide a document (base64 file) or a typed value, or a new version of one */
    params: never;
    query: never;
    body: {
      documentTypeId: string;
      expiresOn?: string | null;
      file?: {
        content: string;
        name: string;
      } | null;
      uploadId?: string | null;
      value?: string | null;
    };
    data: LendingDocumentSubmitted;
    paginated: false;
  };
  "GET /lending/app/home": {
    /** Lenders, open loans, applications under review and accounts */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerHome;
    paginated: false;
  };
  "GET /lending/app/loans": {
    /** The borrower's loans, newest first, as of today */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerLoan[];
    paginated: false;
  };
  "GET /lending/app/loans/{id}": {
    /** A loan as of today, with its repayments */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerLoanDetail;
    paginated: false;
  };
  "POST /lending/app/loans/{id}/repay": {
    /** Start a wallet repayment, up to what the loan owes today */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
    };
    data: LendingRepaymentStarted;
    paginated: false;
  };
  "GET /lending/app/me": {
    /** The signed-in borrower */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerMe;
    paginated: false;
  };
  "POST /lending/app/offers": {
    /** Whether the borrower wants offers by SMS */
    params: never;
    query: never;
    body: {
      accepts: boolean;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "PUT /lending/app/offers": {
    /** Whether the borrower wants offers by SMS (as POST /offers) */
    params: never;
    query: never;
    body: {
      accepts: boolean;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/app/payments/{transactionId}": {
    /** Where a wallet payment stands */
    params: { transactionId: string };
    query: never;
    body: never;
    data: LendingPaymentStatus;
    paginated: false;
  };
  "GET /lending/app/payments/pending": {
    /** The borrower's wallet payment still in flight, if any (to pick the wait back up) */
    params: never;
    query: never;
    body: never;
    data: LendingPendingPayment;
    paginated: false;
  };
  "GET /lending/app/products": {
    /** Products this borrower may apply for */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerProduct[];
    paginated: false;
  };
  "GET /lending/app/products/{id}/eligibility": {
    /** Whether the borrower qualifies, the limit, and what applying needs */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerEligibility;
    paginated: false;
  };
  "POST /lending/app/products/{id}/quote": {
    /** Fee, interest, tax and schedule for an amount */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
    };
    data: LendingQuote;
    paginated: false;
  };
  "GET /lending/app/profile": {
    /** Verified accounts, loan history summary and documents */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerProfile;
    paginated: false;
  };
  "GET /lending/app/providers/{id}/credit": {
    /** The borrower's limit and offers with one lender */
    params: { id: string };
    query: never;
    body: never;
    data: LendingProviderCredit;
    paginated: false;
  };
  "POST /lending/app/uploads": {
    /** Start sending a file in pieces (each small enough for any network on the way); then POST each part, then the document with uploadId */
    params: never;
    query: never;
    body: {
      fileName: string;
      sha256?: string | null;
      size: number;
    };
    data: LendingUploadStarted;
    paginated: false;
  };
  "POST /lending/app/uploads/{id}/parts": {
    /** One piece of a file being sent in pieces (base64) */
    params: { id: string };
    query: never;
    body: {
      content: string;
      index: number;
    };
    data: LendingUploadPart;
    paginated: false;
  };
  "GET /lending/applications": {
    /** Applications (oldest first while waiting for review) */
    params: never;
    query: never;
    body: never;
    data: LendingApplicationListItem[];
    paginated: true;
  };
  "GET /lending/applications/{id}": {
    /** An application with, while open, today's eligibility and documents */
    params: { id: string };
    query: never;
    body: never;
    data: LendingApplicationDetail;
    paginated: false;
  };
  "POST /lending/applications/{id}/approve": {
    /** Approve (re-evaluated as of now; may lower the amount) and disburse */
    params: { id: string };
    query: never;
    body: {
      amount?: string | number | null;
      note?: string | null;
    };
    data: LendingApplicationApproved;
    paginated: false;
  };
  "POST /lending/applications/{id}/reject": {
    /** Reject (the borrower is told by SMS) */
    params: { id: string };
    query: never;
    body: {
      reason: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/applications/documents/{documentId}/file": {
    /** A file uploaded with an application before documents were reviewed ahead */
    params: { documentId: string };
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/borrowers": {
    /** Borrowers (search by phone or name; NPL and status filters) */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerListItem[];
    paginated: true;
  };
  "GET /lending/borrowers/{id}": {
    /** One borrower: accounts, phones, applications, data, documents */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerDetail;
    paginated: false;
  };
  "PUT /lending/borrowers/{id}/branch": {
    /** Say which branch a borrower belongs to (null: the one core banking names) */
    params: { id: string };
    query: never;
    body: {
      branchCode: string | null;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/borrowers/{id}/offers": {
    /** Whether a borrower accepts offers by SMS */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerOffers;
    paginated: false;
  };
  "PUT /lending/borrowers/{id}/offers": {
    /** Record that a borrower wants, or does not want, offers by SMS */
    params: { id: string };
    query: never;
    body: {
      accepts: boolean;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/borrowers/{id}/phone-change": {
    /** Request a change of phone number (always needs approval) */
    params: { id: string };
    query: never;
    body: {
      newPhoneNumber: string;
      reason: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "PATCH /lending/borrowers/{id}/status": {
    /** Block or unblock (loans on the books are not affected) */
    params: { id: string };
    query: never;
    body: {
      reason?: string | null;
      status: "ACTIVE" | "BLOCKED";
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/campaigns": {
    /** Campaigns with how far each has got (paginated) */
    params: never;
    query: never;
    body: never;
    data: LendingSmsCampaign[];
    paginated: true;
  };
  "POST /lending/campaigns": {
    /** Save a campaign as a draft */
    params: never;
    query: never;
    body: {
      audience: {
        days?: number | null;
        group: "ALL" | "NEVER_BORROWED" | "OPEN_LOAN" | "DUE_SOON" | "OVERDUE" | "PAID_OFF";
        productId?: string | null;
      };
      bodyAm: string;
      bodyEn: string;
      name: string;
      providerId?: string | null;
      purpose: "NOTICE" | "OFFER";
      startOn: string;
    };
    data: LendingSmsCampaignCreated;
    paginated: false;
  };
  "GET /lending/campaigns/{id}": {
    /** One campaign */
    params: { id: string };
    query: never;
    body: never;
    data: LendingSmsCampaign;
    paginated: false;
  };
  "PUT /lending/campaigns/{id}": {
    /** Change a draft nobody is deciding on */
    params: { id: string };
    query: never;
    body: {
      audience: {
        days?: number | null;
        group: "ALL" | "NEVER_BORROWED" | "OPEN_LOAN" | "DUE_SOON" | "OVERDUE" | "PAID_OFF";
        productId?: string | null;
      };
      bodyAm: string;
      bodyEn: string;
      name: string;
      providerId?: string | null;
      purpose: "NOTICE" | "OFFER";
      startOn: string;
      version: number;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/campaigns/{id}/cancel": {
    /** Give a campaign up: nobody else is written to */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/campaigns/{id}/pause": {
    /** Stop sending for now (at once) */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/campaigns/{id}/recipients": {
    /** The people of a started campaign and what became of their message (paginated) */
    params: { id: string };
    query: never;
    body: never;
    data: LendingSmsCampaignRecipient[];
    paginated: true;
  };
  "POST /lending/campaigns/{id}/resume": {
    /** Go on sending what was approved */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/campaigns/{id}/submit": {
    /** Ask for a campaign to be started (always needs approval) */
    params: { id: string };
    query: never;
    body: never;
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/campaigns/preview": {
    /** Who would get a message and what it would say, before anything is saved */
    params: never;
    query: never;
    body: {
      audience: {
        days?: number | null;
        group: "ALL" | "NEVER_BORROWED" | "OPEN_LOAN" | "DUE_SOON" | "OVERDUE" | "PAID_OFF";
        productId?: string | null;
      };
      bodyAm: string;
      bodyEn: string;
      name: string;
      providerId?: string | null;
      purpose: "NOTICE" | "OFFER";
      startOn: string;
    };
    data: LendingSmsCampaignPreview;
    paginated: false;
  };
  "GET /lending/credit-scoring/{providerId}": {
    /** Scoring model, field list and data sets of a provider */
    params: { providerId: string };
    query: never;
    body: never;
    data: LendingCreditScoring;
    paginated: false;
  };
  "POST /lending/credit-scoring/{providerId}/data-sets": {
    /** Declare a data set (columns, one phone-number identifier) */
    params: { providerId: string };
    query: never;
    body: {
      columns: Array<{
        isIdentifier: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        name: string;
        options?: string[];
        type: "string" | "number" | "date";
      }>;
      name: string;
    };
    data: LendingDataSet;
    paginated: false;
  };
  "POST /lending/credit-scoring/{providerId}/data-sets/sample": {
    /** Read a sample file's columns to start a data set from (nothing is stored) */
    params: { providerId: string };
    query: never;
    body: {
      file: {
        content: string;
        name: string;
      };
    };
    data: LendingSampleColumns;
    paginated: false;
  };
  "POST /lending/credit-scoring/{providerId}/model": {
    /** Request a new scoring model */
    params: { providerId: string };
    query: never;
    body: {
      parameters: Array<{
        field: string;
        name?: string;
        rules: Array<{
          operator: ">" | "<" | ">=" | "<=" | "==" | "!=" | "between" | "in";
          score: number;
          value: string;
        }>;
        weight: number;
      }>;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/credit-scoring/{providerId}/preview": {
    /** Score a borrower (by phone) or typed values with the stored or a draft model */
    params: { providerId: string };
    query: never;
    body: {
      parameters?: Array<{
        field: string;
        name?: string;
        rules: Array<{
          operator: ">" | "<" | ">=" | "<=" | "==" | "!=" | "between" | "in";
          score: number;
          value: string;
        }>;
        weight: number;
      }>;
      phone?: string;
      values?: Record<string, unknown>;
    };
    data: LendingScorePreview;
    paginated: false;
  };
  "PATCH /lending/credit-scoring/data-sets/{id}": {
    /** Change a data set's name and columns (refused while the model reads what would change) */
    params: { id: string };
    query: never;
    body: {
      columns: Array<{
        isIdentifier: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        name: string;
        options?: string[];
        type: "string" | "number" | "date";
      }>;
      name: string;
      version: number;
    };
    data: LendingDataSet;
    paginated: false;
  };
  "DELETE /lending/credit-scoring/data-sets/{id}": {
    /** Delete a data set and its rows (refused while the model reads its columns) */
    params: { id: string };
    query: never;
    body: never;
    data: LendingDataSet;
    paginated: false;
  };
  "POST /lending/credit-scoring/data-sets/{id}/uploads": {
    /** Upload borrower data (.xlsx or .csv, base64) */
    params: { id: string };
    query: never;
    body: {
      file: {
        content: string;
        name: string;
      };
    };
    data: LendingDataUploadResult;
    paginated: false;
  };
  "POST /lending/cron/tick": {
    /** One maintenance pass (x-cron-secret; closed when CRON_SECRET is not set) */
    params: never;
    query: never;
    body: never;
    data: LendingMaintenanceSummary;
    paginated: false;
  };
  "GET /lending/dashboard": {
    /** The console home: the book, money moved, attention items, products, loan status */
    params: never;
    query: never;
    body: never;
    data: LendingDashboard;
    paginated: false;
  };
  "GET /lending/disbursements": {
    /** Disbursement attempts */
    params: never;
    query: never;
    body: never;
    data: LendingDisbursementRow[];
    paginated: true;
  };
  "POST /lending/disbursements/{id}/resolve": {
    /** Request the outcome of a disbursement left in doubt */
    params: { id: string };
    query: never;
    body: {
      note: string;
      reference?: string;
      resolution: "CONFIRM" | "FAIL";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/disbursements/counts": {
    /** Attempts by status, and whether sending is switched on */
    params: never;
    query: never;
    body: never;
    data: LendingDisbursementCounts;
    paginated: false;
  };
  "POST /lending/disbursements/process-queue": {
    /** Send queued disbursements now (platform staff) */
    params: never;
    query: never;
    body: never;
    data: LendingDisbursementQueueRun;
    paginated: false;
  };
  "GET /lending/document-types": {
    /** Document types with their use */
    params: never;
    query: never;
    body: never;
    data: LendingDocumentType[];
    paginated: false;
  };
  "POST /lending/document-types": {
    /** Request a new document type */
    params: never;
    query: never;
    body: {
      askAboveAmount?: "" | null | null | string | number;
      description?: string;
      kind?: "FILE" | "IMAGE" | "PDF" | "TEXT";
      name: string;
      providerId?: string | null;
      requiresExpiry?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      scope: "GLOBAL" | "PRODUCT";
      sortOrder?: number;
      status?: "ACTIVE" | "INACTIVE";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "PATCH /lending/document-types/{id}": {
    /** Request a change to a document type */
    params: { id: string };
    query: never;
    body: {
      askAboveAmount?: "" | null | null | string | number;
      description?: string;
      name: string;
      requiresExpiry?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      sortOrder?: number;
      status?: "ACTIVE" | "INACTIVE";
      version?: number;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/documents": {
    /** Review queue: documents grouped by borrower (a page of borrowers) */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerDocument[];
    paginated: true;
  };
  "GET /lending/documents/{id}": {
    /** One document with its versions and same-file matches */
    params: { id: string };
    query: never;
    body: never;
    data: LendingBorrowerDocumentDetail;
    paginated: false;
  };
  "POST /lending/documents/{id}/decision": {
    /** Approve or reject a pending document. The borrower is told by SMS, once for documents approved together; an application waiting for them moves on. */
    params: { id: string };
    query: never;
    body: {
      decision: "APPROVE" | "REJECT";
      expiresOn?: string | null;
      note?: string | null;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/documents/{id}/file": {
    /** The stored file (always downloaded, never rendered inline) */
    params: { id: string };
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/eligibility-lists": {
    /** Customer lists of a provider */
    params: never;
    query: never;
    body: never;
    data: LendingEligibilityList[];
    paginated: false;
  };
  "POST /lending/eligibility-lists": {
    /** Create a list from a spreadsheet (.xlsx or .csv, base64) */
    params: never;
    query: never;
    body: {
      description?: string | null;
      file: {
        content: string;
        name: string;
      };
      name: string;
      providerId: string;
    };
    data: LendingListImport;
    paginated: false;
  };
  "DELETE /lending/eligibility-lists/{id}": {
    /** Delete a list no product uses */
    params: { id: string };
    query: never;
    body: never;
    data: LendingEligibilityList;
    paginated: false;
  };
  "GET /lending/eligibility-lists/{id}/export": {
    /** The customers on a list, as a CSV or Excel file that uploads straight back in */
    params: { id: string };
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "POST /lending/eligibility-lists/{id}/import": {
    /** Load a spreadsheet into a list (replace or append) */
    params: { id: string };
    query: never;
    body: {
      file: {
        content: string;
        name: string;
      };
      mode?: "replace" | "append";
    };
    data: LendingListImport;
    paginated: false;
  };
  "GET /lending/eligibility-lists/template": {
    /** A template to fill in (phone, optional name) */
    params: never;
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/loans": {
    /** Loans (filters: status, provider, borrower, overdue, search) */
    params: never;
    query: never;
    body: never;
    data: LendingLoanListItem[];
    paginated: true;
  };
  "GET /lending/loans/{id}": {
    /** A loan with today's position, repayments, disbursements and journals */
    params: { id: string };
    query: never;
    body: never;
    data: LendingLoanDetail;
    paginated: false;
  };
  "GET /lending/loans/{id}/payment-date": {
    /** What the loan owed on a day, and how far back a payment may be dated */
    params: { id: string };
    query: never;
    body: never;
    data: LendingPaymentDate;
    paginated: false;
  };
  "POST /lending/loans/{id}/refund": {
    /** Request an overpayment refund */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
      reference: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/loans/{id}/repayment-evidence": {
    /** Upload the receipt or bank slip of a manual repayment (base64 file) */
    params: { id: string };
    query: never;
    body: {
      file: {
        content: string;
        name: string;
      };
    };
    data: LendingRepaymentEvidence;
    paginated: false;
  };
  "POST /lending/loans/{id}/repayments": {
    /** Record a manual repayment for approval */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
      evidenceId?: string | null;
      note?: string;
      paidOn: string;
      reference: string;
      source: "CASH" | "BANK_TRANSFER" | "CHEQUE" | "OTHER";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/loans/{id}/reverse-payout": {
    /** Request the reversal of a payout the bank confirmed and later returned */
    params: { id: string };
    query: never;
    body: {
      reason: string;
      reference: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/loans/{id}/write-off": {
    /** Request a write-off */
    params: { id: string };
    query: never;
    body: {
      reason: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/notifications/email/logs": {
    /** Staff e-mail delivery log (paginated, filterable) */
    params: never;
    query: never;
    body: never;
    data: LendingStaffEmailLog[];
    paginated: true;
  };
  "GET /lending/notifications/email/summary": {
    /** Staff e-mails sent, failed and skipped in the last 30 days; e-mail set-up */
    params: never;
    query: never;
    body: never;
    data: LendingStaffEmailSummary;
    paginated: false;
  };
  "GET /lending/notifications/email/templates": {
    /** Staff e-mail templates, with who receives each and its default wording */
    params: never;
    query: never;
    body: never;
    data: LendingStaffEmailTemplate[];
    paginated: false;
  };
  "PATCH /lending/notifications/email/templates/{code}": {
    /** Change a staff e-mail: subject, text or on/off. Applies at once. */
    params: { code: string };
    query: never;
    body: {
      active?: boolean;
      body?: string;
      subject?: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /lending/notifications/logs": {
    /** Delivery log (paginated, filterable) */
    params: never;
    query: never;
    body: never;
    data: LendingNotificationLog[];
    paginated: true;
  };
  "GET /lending/notifications/summary": {
    /** Messages sent, failed and skipped in the last 30 days; SMS set-up */
    params: never;
    query: never;
    body: never;
    data: LendingNotificationSummary;
    paginated: false;
  };
  "GET /lending/notifications/templates": {
    /** Borrower message templates, with their default wording */
    params: never;
    query: never;
    body: never;
    data: LendingNotificationTemplate[];
    paginated: false;
  };
  "PATCH /lending/notifications/templates/{code}": {
    /** Change a message: wording (en/am) or on/off. Applies at once. */
    params: { code: string };
    query: never;
    body: {
      active?: boolean;
      bodyAm?: string | null;
      bodyEn?: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /lending/payment-callback": {
    /** Payment gateway callback (the answer for the gateway is in the data) */
    params: never;
    query: never;
    body: never;
    data: LendingPaymentCallbackAnswer;
    paginated: false;
  };
  "POST /lending/payment/callback": {
    /** Payment gateway callback (the answer for the gateway is in the data) */
    params: never;
    query: never;
    body: never;
    data: LendingPaymentCallbackAnswer;
    paginated: false;
  };
  "POST /lending/payments/{id}/settle": {
    /** Request the booking of a wallet payment from the bank’s reference */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
      note?: string;
      paidOn: string;
      reference: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/payments/unbooked": {
    /** Wallet payments that are not on their loan (never confirmed, refused, or with another amount) */
    params: never;
    query: never;
    body: never;
    data: LendingUnbookedPayment[];
    paginated: true;
  };
  "GET /lending/products": {
    /** Products with their provider and loan counts */
    params: never;
    query: never;
    body: never;
    data: LendingProductListItem[];
    paginated: false;
  };
  "POST /lending/products": {
    /** Create a product as a draft (its activation is what needs approval) */
    params: never;
    query: never;
    body: {
      accrueInterestAfterMaturity: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      allowConcurrentLoans?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      code: string;
      cycleConfig?: {
        cycles: number[];
        enabled: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        grades: {
          label: string;
          minScore: number;
          percents: number[];
        }[];
        lateSetsBack?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        metric: "PAID_OFF_LOANS" | "ON_TIME_LOANS" | "EARLY_LOANS";
      } | null;
      description?: string;
      documentTypeIds?: string[];
      durationDays: number;
      eligibilityFilter?: Record<string, string> | null;
      eligibilityListId?: string | null;
      installmentCount: number;
      interestBasis: "SIMPLE" | "COMPOUND";
      interestType: "NONE" | "FIXED_DAILY" | "PERCENT_DAILY";
      interestValue: string | number;
      maxAmount: string | number;
      minAmount: string | number;
      name: string;
      penaltyRules: Array<{
        frequency: "DAILY" | "ONCE";
        fromDay: number;
        toDay: number | null | null | "";
        type: "FIXED" | "PERCENT_PRINCIPAL" | "PERCENT_BALANCE";
        value: string | number;
      }>;
      providerId: string;
      requiresReview?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      requiresScoring?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      serviceFeeType: "NONE" | "FIXED" | "PERCENT";
      serviceFeeValue: string | number;
    };
    data: string;
    paginated: false;
  };
  "GET /lending/products/{id}": {
    /** One product with its tiers */
    params: { id: string };
    query: never;
    body: never;
    data: LendingProduct;
    paginated: false;
  };
  "PATCH /lending/products/{id}": {
    /** Change pricing and rules: at once for a draft, by request for a live product (new loans only) */
    params: { id: string };
    query: never;
    body: {
      accrueInterestAfterMaturity: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      allowConcurrentLoans?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      code: string;
      cycleConfig?: {
        cycles: number[];
        enabled: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        grades: {
          label: string;
          minScore: number;
          percents: number[];
        }[];
        lateSetsBack?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
        metric: "PAID_OFF_LOANS" | "ON_TIME_LOANS" | "EARLY_LOANS";
      } | null;
      description?: string;
      documentTypeIds?: string[];
      durationDays: number;
      eligibilityFilter?: Record<string, string> | null;
      eligibilityListId?: string | null;
      installmentCount: number;
      interestBasis: "SIMPLE" | "COMPOUND";
      interestType: "NONE" | "FIXED_DAILY" | "PERCENT_DAILY";
      interestValue: string | number;
      maxAmount: string | number;
      minAmount: string | number;
      name: string;
      penaltyRules: Array<{
        frequency: "DAILY" | "ONCE";
        fromDay: number;
        toDay: number | null | null | "";
        type: "FIXED" | "PERCENT_PRINCIPAL" | "PERCENT_BALANCE";
        value: string | number;
      }>;
      providerId: string;
      requiresReview?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      requiresScoring?: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      serviceFeeType: "NONE" | "FIXED" | "PERCENT";
      serviceFeeValue: string | number;
      version?: number;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/products/{id}/quote": {
    /** What a loan of this amount would cost (same engine as a real loan) */
    params: { id: string };
    query: never;
    body: {
      amount: string | number;
    };
    data: LendingQuote;
    paginated: false;
  };
  "POST /lending/products/{id}/status": {
    /** Request activation or deactivation */
    params: { id: string };
    query: never;
    body: {
      status: "ACTIVE" | "INACTIVE";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "PUT /lending/products/{id}/tiers": {
    /** A new loan amount tier table: at once for a draft, by request for a live product */
    params: { id: string };
    query: never;
    body: {
      tiers: Array<{
        maxAmount: string | number;
        maxScore: number;
        minScore: number;
      }>;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/products/form-options": {
    /** Providers, documents and customer lists the product designer offers */
    params: never;
    query: never;
    body: never;
    data: LendingProductFormOptions;
    paginated: false;
  };
  "GET /lending/providers": {
    /** Providers, with product count and fund balances */
    params: never;
    query: never;
    body: never;
    data: LendingProviderListItem[];
    paginated: false;
  };
  "POST /lending/providers": {
    /** Request a new provider, with its initial capital if given (created once approved) */
    params: never;
    query: never;
    body: {
      capitalReference?: string | null;
      code: string;
      collectionAccountNo?: string | null;
      colorHex?: string;
      displayOrder?: number;
      fundingAccountNo?: string | null;
      icon?: string;
      initialCapital?: string | number | null;
      name: string;
      nplThresholdDays?: number;
      status?: "ACTIVE" | "INACTIVE";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/providers/{id}": {
    /** One provider: products, recent terms, fund position */
    params: { id: string };
    query: never;
    body: never;
    data: LendingProviderDetail;
    paginated: false;
  };
  "PATCH /lending/providers/{id}": {
    /** Request a change to a provider */
    params: { id: string };
    query: never;
    body: {
      code: string;
      collectionAccountNo?: string | null;
      colorHex?: string;
      displayOrder?: number;
      fundingAccountNo?: string | null;
      icon?: string;
      name: string;
      nplThresholdDays?: number;
      status?: "ACTIVE" | "INACTIVE";
      version?: number;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "POST /lending/providers/{id}/terms": {
    /** Request a new version of the terms & conditions */
    params: { id: string };
    query: never;
    body: {
      content: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/repayment-evidence/{id}": {
    /** The receipt or bank slip behind a manual repayment */
    params: { id: string };
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/repayments": {
    /** Repayments and failed wallet payments in a date range */
    params: never;
    query: never;
    body: never;
    data: LendingRepaymentRow[];
    paginated: true;
  };
  "POST /lending/repayments/{id}/reverse": {
    /** Request the reversal of a posted repayment */
    params: { id: string };
    query: never;
    body: {
      reason: string;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /lending/repayments/totals": {
    /** Counts and the posted total for the same range and filters */
    params: never;
    query: never;
    body: never;
    data: LendingRepaymentTotals;
    paginated: false;
  };
  "GET /lending/reports/aging": {
    /** NBE asset classification and days-past-due buckets */
    params: never;
    query: never;
    body: never;
    data: LendingReportAging;
    paginated: false;
  };
  "GET /lending/reports/borrower-aging": {
    /** Borrowers by their worst arrears (past due only, unless a class is chosen) */
    params: never;
    query: never;
    body: never;
    data: LendingBorrowerAgingRow[];
    paginated: true;
  };
  "GET /lending/reports/collections": {
    /** Posted receipts per provider and value date, with the principal still owed each day */
    params: never;
    query: never;
    body: never;
    data: LendingReportCollections;
    paginated: false;
  };
  "GET /lending/reports/disbursements": {
    /** Each loan's payout in the period: what was asked, what core banking credited */
    params: never;
    query: never;
    body: never;
    data: LendingDisbursementReport;
    paginated: false;
  };
  "GET /lending/reports/export": {
    /** A report as CSV or Excel, with the filters on screen (audited) */
    params: never;
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/reports/fund-utilization": {
    /** How much of each provider's fund is at work */
    params: never;
    query: never;
    body: never;
    data: LendingFundUtilizationRow[];
    paginated: false;
  };
  "GET /lending/reports/income": {
    /** Income earned (ledger) against collected (receipts), per provider */
    params: never;
    query: never;
    body: never;
    data: LendingIncomeRow[];
    paginated: false;
  };
  "GET /lending/reports/loans": {
    /** Loans paid out in the period, with what each still owes and where it stands */
    params: never;
    query: never;
    body: never;
    data: LendingLoanReport;
    paginated: false;
  };
  "GET /lending/reports/options": {
    /** What the report screen offers: providers, branches and districts, and the business date */
    params: never;
    query: never;
    body: never;
    data: LendingReportOptions;
    paginated: false;
  };
  "GET /lending/reports/overview": {
    /** Money lent and received in the period, with a trend; the book today */
    params: never;
    query: never;
    body: never;
    data: LendingReportOverview;
    paginated: false;
  };
  "GET /lending/reports/portfolio": {
    /** The active book per provider, with PAR and fund position */
    params: never;
    query: never;
    body: never;
    data: LendingPortfolioRow[];
    paginated: false;
  };
  "GET /lending/reports/products": {
    /** How each product's loans are doing */
    params: never;
    query: never;
    body: never;
    data: LendingProductPerformanceRow[];
    paginated: false;
  };
  "GET /lending/reports/regulatory": {
    /** The National Bank's loan register for loans disbursed in the period */
    params: never;
    query: never;
    body: never;
    data: LendingRegulatoryRegister;
    paginated: false;
  };
  "GET /lending/reports/repayments": {
    /** Receipts with a value date in the period, split as they were applied */
    params: never;
    query: never;
    body: never;
    data: LendingRepaymentReport;
    paginated: false;
  };
  "GET /lending/reports/summary": {
    /** Lent and received in the period; outstanding, overdue and NPL today */
    params: never;
    query: never;
    body: never;
    data: LendingReportSummary;
    paginated: false;
  };
  "GET /lending/reports/workbook": {
    /** Several reports as one Excel workbook, a sheet each (audited) */
    params: never;
    query: never;
    body: never;
    data: LendingFile;
    paginated: false;
  };
  "GET /lending/staff-scopes": {
    /** Scopes of the given users (comma-separated ids) */
    params: never;
    query: never;
    body: never;
    data: LendingStaffScope[];
    paginated: false;
  };
  "GET /lending/staff-scopes/{userId}": {
    /** A user's provider, branches and districts */
    params: { userId: string };
    query: never;
    body: never;
    data: LendingStaffScope;
    paginated: false;
  };
  "PUT /lending/staff-scopes/{userId}": {
    /** Confine a user to one provider, or clear it (their sessions end) */
    params: { userId: string };
    query: never;
    body: {
      providerId: string | null;
    };
    data: LendingStaffScope;
    paginated: false;
  };
  "PUT /lending/staff-scopes/{userId}/units": {
    /** Confine a user to branches and districts, or clear them (their sessions end) */
    params: { userId: string };
    query: never;
    body: {
      units: Array<{
        code: string;
        kind: "BRANCH" | "DISTRICT";
      }>;
    };
    data: LendingStaffScope;
    paginated: false;
  };
  "GET /lending/staff-scopes/me": {
    /** The provider and branches the signed-in member works for (none: platform staff) */
    params: never;
    query: never;
    body: never;
    data: LendingStaffScope;
    paginated: false;
  };
  "GET /lending/staff-scopes/units": {
    /** The branches, districts and providers a user may be confined to */
    params: never;
    query: never;
    body: never;
    data: LendingStaffUnits;
    paginated: false;
  };
  "GET /lending/taxes": {
    /** Tax rules */
    params: never;
    query: never;
    body: never;
    data: LendingTax[];
    paginated: false;
  };
  "POST /lending/taxes": {
    /** Request a new tax rule */
    params: never;
    query: never;
    body: {
      appliesToFee: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      appliesToInterest: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      appliesToPenalty: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      name: string;
      ratePercent: string | number;
      status: "ACTIVE" | "INACTIVE";
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "PATCH /lending/taxes/{id}": {
    /** Request a change to a tax rule (existing loans keep their tax) */
    params: { id: string };
    query: never;
    body: {
      appliesToFee: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      appliesToInterest: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      appliesToPenalty: boolean | "0" | "1" | "true" | "false" | "on" | "off";
      name: string;
      ratePercent: string | number;
      status: "ACTIVE" | "INACTIVE";
      version?: number;
    };
    data: ApprovalTicket;
    paginated: false;
  };
  "GET /notifications": {
    /** List my notifications (folder, category, search, paging) */
    params: never;
    query: never;
    body: never;
    data: Notification[];
    paginated: true;
  };
  "GET /notifications/{id}": {
    /** One of my notifications */
    params: { id: string };
    query: never;
    body: never;
    data: Notification;
    paginated: false;
  };
  "POST /notifications/actions": {
    /** Bulk action: read, unread, star, unstar, archive, unarchive, trash, restore, delete */
    params: never;
    query: never;
    body: {
      action: "read" | "unread" | "star" | "unstar" | "archive" | "unarchive" | "trash" | "restore" | "delete";
      ids: string[];
    } | {
      action: "read" | "unread" | "star" | "unstar" | "archive" | "unarchive" | "trash" | "restore" | "delete";
      category?: string;
      folder: "inbox" | "unread" | "starred" | "archived" | "trash" | "all";
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /notifications/broadcast": {
    /** Send an announcement to everyone or to selected roles */
    params: never;
    query: never;
    body: {
      audience: "ALL" | "ROLES";
      body: string;
      link?: string | null;
      roles?: string[];
      severity?: "INFO" | "WARNING" | "CRITICAL";
      title: string;
    };
    data: Record<string, unknown>;
    paginated: false;
  };
  "GET /notifications/preferences": {
    /** My delivery channels per category */
    params: never;
    query: never;
    body: never;
    data: NotificationPreference[];
    paginated: false;
  };
  "PUT /notifications/preferences": {
    /** Save my delivery channels (security alerts stay on in-app) */
    params: never;
    query: never;
    body: {
      preferences: Array<{
        category: "APPROVAL" | "SECURITY" | "SYSTEM" | "ANNOUNCEMENT";
        email: boolean;
        inApp: boolean;
      }>;
    };
    data: NotificationPreference[];
    paginated: false;
  };
  "GET /notifications/summary": {
    /** Counters per folder/category and the latest messages (bell menu) */
    params: never;
    query: never;
    body: never;
    data: NotificationSummary;
    paginated: false;
  };
  "GET /options": {
    /** Option sources available to the caller */
    params: never;
    query: never;
    body: never;
    data: OptionSourceInfo[];
    paginated: false;
  };
  "GET /options/{source}": {
    /** Searchable, paginated options of a record source (permission checked per source) */
    params: { source: string };
    query: { locale?: string; parent?: string; values?: string; search?: string; pageSize?: string; page?: string };
    body: never;
    data: RecordOption[];
    paginated: true;
  };
  "GET /permissions": {
    /** Permission catalogue (assignable permission codes) */
    params: never;
    query: never;
    body: never;
    data: PermissionDefinition[];
    paginated: false;
  };
  "PATCH /reference-data/items/{id}": {
    /** Update an item (codes are permanent); 202 when it needs approval */
    params: { id: string };
    query: never;
    body: {
      active?: boolean;
      attributes?: Record<string, string | number | boolean | null | null>;
      description?: string | null;
      label?: string;
      labels?: Record<string, string>;
      parentCode?: string | null;
      sortOrder?: number;
      validFrom?: string | string | null;
      validTo?: string | string | null;
      version: number;
    };
    data: ReferenceDataItem;
    paginated: false;
  };
  "DELETE /reference-data/items/{id}": {
    /** Delete an item (its code is never reused); 202 when it needs approval */
    params: { id: string };
    query: never;
    body: never;
    data: ReferenceDataItem;
    paginated: false;
  };
  "GET /reference-data/lookups/{type}": {
    /** Options of a list for dropdowns (translated, effective items) */
    params: { type: string };
    query: never;
    body: never;
    data: LookupOption[];
    paginated: false;
  };
  "GET /reference-data/types": {
    /** Reference data lists */
    params: never;
    query: { page?: string; pageSize?: string; sort?: string; search?: string; "filter[isSystem]"?: string };
    body: never;
    data: ReferenceDataType[];
    paginated: true;
  };
  "POST /reference-data/types": {
    /** Create a list (with custom item attributes) */
    params: never;
    query: never;
    body: {
      attributes?: Array<{
        key: string;
        label: string;
        options?: string[];
        required?: boolean;
        type: "text" | "number" | "boolean" | "date" | "select";
      }>;
      code: string;
      description?: string | null;
      name: string;
      parentTypeCode?: string | null;
    };
    data: ReferenceDataType;
    paginated: false;
  };
  "GET /reference-data/types/{type}": {
    /** One list with its attribute definitions */
    params: { type: string };
    query: never;
    body: never;
    data: ReferenceDataType;
    paginated: false;
  };
  "PATCH /reference-data/types/{type}": {
    /** Update a list (requires the current version) */
    params: { type: string };
    query: never;
    body: {
      attributes?: Array<{
        key: string;
        label: string;
        options?: string[];
        required?: boolean;
        type: "text" | "number" | "boolean" | "date" | "select";
      }>;
      description?: string | null;
      name?: string;
      parentTypeCode?: string | null;
      version: number;
    };
    data: ReferenceDataType;
    paginated: false;
  };
  "DELETE /reference-data/types/{type}": {
    /** Delete an empty, non-system list */
    params: { type: string };
    query: never;
    body: never;
    data: ReferenceDataType;
    paginated: false;
  };
  "GET /reference-data/types/{type}/items": {
    /** Items of a list (paginated, searchable) */
    params: { type: string };
    query: { page?: string; pageSize?: string; sort?: string; search?: string; "filter[active]"?: string; "filter[parentCode]"?: string; "filter[code]"?: string };
    body: never;
    data: ReferenceDataItem[];
    paginated: true;
  };
  "POST /reference-data/types/{type}/items": {
    /** Add an item; 202 when it needs approval */
    params: { type: string };
    query: never;
    body: {
      active?: boolean;
      attributes?: Record<string, string | number | boolean | null | null>;
      code: string;
      description?: string | null;
      label: string;
      labels?: Record<string, string>;
      parentCode?: string | null;
      sortOrder?: number;
      validFrom?: string | string | null;
      validTo?: string | string | null;
    };
    data: ReferenceDataItem;
    paginated: false;
  };
  "POST /reference-data/types/{type}/items/import": {
    /** Add the items of a file; each row is added or refused on its own */
    params: { type: string };
    query: never;
    body: {
      rows: Record<string, unknown>[];
    };
    data: ReferenceDataImport;
    paginated: false;
  };
  "GET /roles": {
    /** List roles (paginated, searchable) */
    params: never;
    query: { page?: string; pageSize?: string; sort?: string; search?: string; "filter[id]"?: string; "filter[isSystem]"?: string };
    body: never;
    data: Role[];
    paginated: true;
  };
  "POST /roles": {
    /** Create a role (only with permissions you hold); 202 when it needs approval */
    params: never;
    query: never;
    body: {
      code: string;
      description?: string | null;
      name: string;
      permissions: string[];
    };
    data: Role;
    paginated: false;
  };
  "GET /roles/{id}": {
    /** Get a role */
    params: { id: string };
    query: never;
    body: never;
    data: Role;
    paginated: false;
  };
  "PATCH /roles/{id}": {
    /** Update a role (requires the current version); 202 when it needs approval */
    params: { id: string };
    query: never;
    body: {
      description?: string | null;
      name?: string;
      permissions?: string[];
      version: number;
    };
    data: Role;
    paginated: false;
  };
  "DELETE /roles/{id}": {
    /** Delete a role (not system roles, not roles in use); 202 when it needs approval */
    params: { id: string };
    query: never;
    body: never;
    data: Role;
    paginated: false;
  };
  "GET /settings": {
    /** Every setting with its definition and effective value */
    params: never;
    query: never;
    body: never;
    data: Settings;
    paginated: false;
  };
  "PATCH /settings": {
    /** Change settings (only the keys sent are touched); sensitive ones are submitted for approval */
    params: never;
    query: never;
    body: {
      values: Record<string, string | number | boolean | null | null>;
    };
    data: Settings;
    paginated: false;
  };
  "GET /settings/public": {
    /** Settings every signed-in user may read (branding, formats) */
    params: never;
    query: never;
    body: never;
    data: PublicSettings;
    paginated: false;
  };
  "GET /users": {
    /** List users (scoped by the caller’s grant: all / branch / own) */
    params: never;
    query: { page?: string; pageSize?: string; sort?: string; search?: string; "filter[id]"?: string; "filter[status]"?: string; "filter[branchCode]"?: string; "filter[mfaEnabled]"?: string; "filter[createdAt]"?: string; "filter[deleted]"?: string };
    body: never;
    data: User[];
    paginated: true;
  };
  "POST /users": {
    /** Create a user (transactional, idempotent, audited) */
    params: never;
    query: never;
    body: {
      branchCode?: string | null;
      email: string;
      fullName: string;
      password: string;
      phoneNumber: string;
      roles: string[];
    };
    data: User;
    paginated: false;
  };
  "GET /users/{id}": {
    /** Get a user by id (ABAC: own / branch / any) */
    params: { id: string };
    query: never;
    body: never;
    data: User;
    paginated: false;
  };
  "PATCH /users/{id}": {
    /** Update a user (requires the current `version`); 202 when it needs approval. Locking or disabling takes effect at once. */
    params: { id: string };
    query: never;
    body: {
      branchCode?: string | null;
      email?: string;
      fullName?: string;
      phoneNumber?: string;
      roles?: string[];
      status?: "ACTIVE" | "LOCKED" | "DISABLED";
      version: number;
    };
    data: User;
    paginated: false;
  };
  "DELETE /users/{id}": {
    /** Soft-delete a user and end their sessions; 202 when it needs approval */
    params: { id: string };
    query: never;
    body: never;
    data: User;
    paginated: false;
  };
  "POST /users/{id}/reset-password": {
    /** Set a temporary password and end the user's sessions */
    params: { id: string };
    query: never;
    body: {
      newPassword: string;
    };
    data: User;
    paginated: false;
  };
  "POST /users/{id}/restore": {
    /** Restore a soft-deleted user */
    params: { id: string };
    query: never;
    body: never;
    data: User;
    paginated: false;
  };
  "POST /users/{id}/sessions/terminate": {
    /** Sign the user out of every device */
    params: { id: string };
    query: never;
    body: never;
    data: Record<string, unknown>;
    paginated: false;
  };
  "POST /users/{id}/unlock": {
    /** Unlock an account locked after failed sign-ins */
    params: { id: string };
    query: never;
    body: never;
    data: User;
    paginated: false;
  };
  "GET /users/me": {
    /** Current user profile (roles and effective permissions) */
    params: never;
    query: never;
    body: never;
    data: UserProfile;
    paginated: false;
  };
  "PATCH /users/me": {
    /** Update my display name and phone number (self-service) */
    params: never;
    query: never;
    body: {
      fullName?: string;
      version: number;
    };
    data: UserProfile;
    paginated: false;
  };
  "GET /health/live": {
    /** Liveness probe */
    params: never;
    query: never;
    body: never;
    data: unknown;
    paginated: false;
  };
  "GET /health/ready": {
    /** Readiness probe (database, key/value store, circuit breakers) */
    params: never;
    query: never;
    body: never;
    data: unknown;
    paginated: false;
  };
}

export type ApiOperation = keyof ApiOperations;
/** Response `data` of an endpoint, e.g. ApiData<'GET /roles/{id}'>. */
export type ApiData<K extends ApiOperation> = ApiOperations[K]['data'];
/** Request body of an endpoint, e.g. ApiBody<'POST /roles'>. */
export type ApiBody<K extends ApiOperation> = ApiOperations[K]['body'];
export type ApiQuery<K extends ApiOperation> = ApiOperations[K]['query'];

/** Backend error-code catalogue (stable product contract). */
export const API_ERROR_CODES = [
  "INTERNAL_ERROR",
  "VALIDATION_FAILED",
  "BAD_REQUEST",
  "NOT_FOUND",
  "ROUTE_NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "CONFLICT",
  "CONCURRENCY_CONFLICT",
  "BUSINESS_RULE_VIOLATION",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "RATE_LIMITED",
  "SERVICE_UNAVAILABLE",
  "UNAUTHENTICATED",
  "AUTH_INVALID_CREDENTIALS",
  "AUTH_ACCOUNT_LOCKED",
  "AUTH_ACCOUNT_DISABLED",
  "AUTH_TOKEN_INVALID",
  "AUTH_TOKEN_EXPIRED",
  "AUTH_SESSION_EXPIRED",
  "AUTH_SESSION_REVOKED",
  "AUTH_REFRESH_TOKEN_INVALID",
  "AUTH_REFRESH_TOKEN_REUSED",
  "AUTH_MFA_INVALID_CODE",
  "AUTH_MFA_CHALLENGE_INVALID",
  "AUTH_MFA_TOO_MANY_ATTEMPTS",
  "AUTH_MFA_METHOD_UNSUPPORTED",
  "AUTH_EXTERNAL_TOKEN_INVALID",
  "AUTH_EXTERNAL_IDENTITY_UNLINKED",
  "AUTH_PROVIDER_UNAVAILABLE",
  "AUTH_PASSWORD_CHANGE_INVALID",
  "AUTH_PASSWORD_RESET_INVALID",
  "APPROVAL_NOT_PENDING",
  "APPROVAL_SELF_DECISION",
  "APPROVAL_ALREADY_PENDING",
  "FORBIDDEN",
  "SERVICE_AUTH_FAILED",
  "PAYLOAD_ENCRYPTION_REQUIRED",
  "PAYLOAD_DECRYPTION_FAILED",
  "IDEMPOTENCY_KEY_MISSING",
  "IDEMPOTENCY_KEY_INVALID",
  "IDEMPOTENCY_IN_PROGRESS",
  "IDEMPOTENCY_KEY_REUSED",
  "EXTERNAL_SERVICE_ERROR",
  "EXTERNAL_SERVICE_TIMEOUT",
  "EXTERNAL_SERVICE_UNAVAILABLE"
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];
