BEGIN TRY

BEGIN TRAN;

-- CreateSchema
IF NOT EXISTS (SELECT * FROM sys.schemas WHERE name = N'dbo') EXEC sp_executesql N'CREATE SCHEMA [dbo];';

-- CreateTable
CREATE TABLE [dbo].[User] (
    [id] NVARCHAR(1000) NOT NULL,
    [fullName] NVARCHAR(1000) NOT NULL,
    [email] NVARCHAR(1000) NOT NULL,
    [phoneNumber] NVARCHAR(1000) NOT NULL,
    [password] NVARCHAR(1000) NOT NULL,
    [passwordChangeRequired] BIT NOT NULL CONSTRAINT [User_passwordChangeRequired_df] DEFAULT 1,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [User_status_df] DEFAULT 'ACTIVE',
    [roleId] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000),
    [lastLoginAt] DATETIME2,
    [failedLoginCount] INT NOT NULL CONSTRAINT [User_failedLoginCount_df] DEFAULT 0,
    [lockedUntil] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [User_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [User_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [User_email_key] UNIQUE NONCLUSTERED ([email]),
    CONSTRAINT [User_phoneNumber_key] UNIQUE NONCLUSTERED ([phoneNumber])
);

-- CreateTable
CREATE TABLE [dbo].[Role] (
    [id] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [description] NVARCHAR(1000),
    [permissions] NVARCHAR(max) NOT NULL,
    [isSystem] BIT NOT NULL CONSTRAINT [Role_isSystem_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Role_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Role_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Role_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[Session] (
    [id] NVARCHAR(1000) NOT NULL,
    [userId] NVARCHAR(1000) NOT NULL,
    [refreshToken] NVARCHAR(1000) NOT NULL,
    [jti] NVARCHAR(1000),
    [revoked] BIT NOT NULL CONSTRAINT [Session_revoked_df] DEFAULT 0,
    [expiresAt] DATETIME2 NOT NULL,
    [lastActivity] DATETIME2 NOT NULL CONSTRAINT [Session_lastActivity_df] DEFAULT CURRENT_TIMESTAMP,
    [ipAddress] NVARCHAR(1000),
    [userAgent] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Session_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Session_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Session_refreshToken_key] UNIQUE NONCLUSTERED ([refreshToken])
);

-- CreateTable
CREATE TABLE [dbo].[AuditLog] (
    [id] NVARCHAR(1000) NOT NULL,
    [actorId] NVARCHAR(1000) NOT NULL,
    [actorName] NVARCHAR(1000),
    [actorType] NVARCHAR(1000) NOT NULL CONSTRAINT [AuditLog_actorType_df] DEFAULT 'ADMIN',
    [action] NVARCHAR(1000) NOT NULL,
    [entity] NVARCHAR(1000),
    [entityId] NVARCHAR(1000),
    [details] NVARCHAR(max),
    [ipAddress] NVARCHAR(1000),
    [userAgent] NVARCHAR(1000),
    [correlationId] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AuditLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SystemSetting] (
    [key] NVARCHAR(1000) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedById] NVARCHAR(1000),
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [SystemSetting_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[PendingChange] (
    [id] NVARCHAR(1000) NOT NULL,
    [entityType] NVARCHAR(1000) NOT NULL,
    [entityId] NVARCHAR(1000),
    [action] NVARCHAR(1000) NOT NULL,
    [payload] NVARCHAR(max) NOT NULL,
    [previousData] NVARCHAR(max),
    [changedFields] NVARCHAR(max),
    [summary] NVARCHAR(1000),
    [providerId] NVARCHAR(1000),
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [PendingChange_status_df] DEFAULT 'PENDING',
    [createdById] NVARCHAR(1000) NOT NULL,
    [decidedById] NVARCHAR(1000),
    [decidedAt] DATETIME2,
    [comment] NVARCHAR(2000),
    [failureReason] NVARCHAR(2000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PendingChange_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [PendingChange_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[LoanProvider] (
    [id] NVARCHAR(1000) NOT NULL,
    [code] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [colorHex] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProvider_colorHex_df] DEFAULT '#E0A70B',
    [icon] NVARCHAR(max) NOT NULL CONSTRAINT [LoanProvider_icon_df] DEFAULT 'Landmark',
    [displayOrder] INT NOT NULL CONSTRAINT [LoanProvider_displayOrder_df] DEFAULT 0,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProvider_status_df] DEFAULT 'ACTIVE',
    [fundingAccountNo] NVARCHAR(1000),
    [collectionAccountNo] NVARCHAR(1000),
    [nplThresholdDays] INT NOT NULL CONSTRAINT [LoanProvider_nplThresholdDays_df] DEFAULT 90,
    [reservedFunds] DECIMAL(18,2) NOT NULL CONSTRAINT [LoanProvider_reservedFunds_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanProvider_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [LoanProvider_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LoanProvider_code_key] UNIQUE NONCLUSTERED ([code]),
    CONSTRAINT [LoanProvider_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[LoanProduct] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [code] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [description] NVARCHAR(2000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProduct_status_df] DEFAULT 'DRAFT',
    [minAmount] DECIMAL(18,2) NOT NULL,
    [maxAmount] DECIMAL(18,2) NOT NULL,
    [durationDays] INT NOT NULL,
    [installmentCount] INT NOT NULL CONSTRAINT [LoanProduct_installmentCount_df] DEFAULT 1,
    [serviceFeeType] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProduct_serviceFeeType_df] DEFAULT 'NONE',
    [serviceFeeValue] DECIMAL(18,6) NOT NULL CONSTRAINT [LoanProduct_serviceFeeValue_df] DEFAULT 0,
    [interestType] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProduct_interestType_df] DEFAULT 'NONE',
    [interestValue] DECIMAL(18,6) NOT NULL CONSTRAINT [LoanProduct_interestValue_df] DEFAULT 0,
    [interestBasis] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanProduct_interestBasis_df] DEFAULT 'SIMPLE',
    [accrueInterestAfterMaturity] BIT NOT NULL CONSTRAINT [LoanProduct_accrueInterestAfterMaturity_df] DEFAULT 0,
    [penaltyRules] NVARCHAR(max) NOT NULL CONSTRAINT [LoanProduct_penaltyRules_df] DEFAULT '[]',
    [allowConcurrentLoans] BIT NOT NULL CONSTRAINT [LoanProduct_allowConcurrentLoans_df] DEFAULT 0,
    [requiresReview] BIT NOT NULL CONSTRAINT [LoanProduct_requiresReview_df] DEFAULT 0,
    [requiredDocuments] NVARCHAR(max) NOT NULL CONSTRAINT [LoanProduct_requiredDocuments_df] DEFAULT '[]',
    [documentTypeIds] NVARCHAR(max) NOT NULL CONSTRAINT [LoanProduct_documentTypeIds_df] DEFAULT '[]',
    [requiresScoring] BIT NOT NULL CONSTRAINT [LoanProduct_requiresScoring_df] DEFAULT 1,
    [eligibilityFilter] NVARCHAR(max),
    [eligibilityListId] NVARCHAR(1000),
    [cycleConfig] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanProduct_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [LoanProduct_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LoanProduct_providerId_code_key] UNIQUE NONCLUSTERED ([providerId],[code]),
    CONSTRAINT [LoanProduct_providerId_name_key] UNIQUE NONCLUSTERED ([providerId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[EligibilityList] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [description] NVARCHAR(300),
    [fileName] NVARCHAR(1000),
    [createdById] NVARCHAR(1000) NOT NULL,
    [createdBy] NVARCHAR(1000),
    [updatedById] NVARCHAR(1000),
    [updatedBy] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [EligibilityList_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [EligibilityList_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [EligibilityList_providerId_name_key] UNIQUE NONCLUSTERED ([providerId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[EligibilityListEntry] (
    [id] NVARCHAR(1000) NOT NULL,
    [listId] NVARCHAR(1000) NOT NULL,
    [phoneNumber] NVARCHAR(1000) NOT NULL,
    [fullName] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [EligibilityListEntry_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [EligibilityListEntry_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [EligibilityListEntry_listId_phoneNumber_key] UNIQUE NONCLUSTERED ([listId],[phoneNumber])
);

-- CreateTable
CREATE TABLE [dbo].[LoanAmountTier] (
    [id] NVARCHAR(1000) NOT NULL,
    [productId] NVARCHAR(1000) NOT NULL,
    [minScore] INT NOT NULL,
    [maxScore] INT NOT NULL,
    [maxAmount] DECIMAL(18,2) NOT NULL,
    CONSTRAINT [LoanAmountTier_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[TaxRule] (
    [id] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [ratePercent] DECIMAL(9,6) NOT NULL,
    [appliesToFee] BIT NOT NULL CONSTRAINT [TaxRule_appliesToFee_df] DEFAULT 0,
    [appliesToInterest] BIT NOT NULL CONSTRAINT [TaxRule_appliesToInterest_df] DEFAULT 0,
    [appliesToPenalty] BIT NOT NULL CONSTRAINT [TaxRule_appliesToPenalty_df] DEFAULT 0,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [TaxRule_status_df] DEFAULT 'ACTIVE',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TaxRule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [TaxRule_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TaxRule_name_key] UNIQUE NONCLUSTERED ([name])
);

-- CreateTable
CREATE TABLE [dbo].[TermsVersion] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [version] INT NOT NULL,
    [content] NVARCHAR(max) NOT NULL,
    [isActive] BIT NOT NULL CONSTRAINT [TermsVersion_isActive_df] DEFAULT 0,
    [publishedAt] DATETIME2 NOT NULL CONSTRAINT [TermsVersion_publishedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TermsVersion_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TermsVersion_providerId_version_key] UNIQUE NONCLUSTERED ([providerId],[version])
);

-- CreateTable
CREATE TABLE [dbo].[TermsAcceptance] (
    [id] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [termsId] NVARCHAR(1000) NOT NULL,
    [acceptedAt] DATETIME2 NOT NULL CONSTRAINT [TermsAcceptance_acceptedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TermsAcceptance_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TermsAcceptance_borrowerId_termsId_key] UNIQUE NONCLUSTERED ([borrowerId],[termsId])
);

-- CreateTable
CREATE TABLE [dbo].[ScoringParameter] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [weight] INT NOT NULL,
    [sortOrder] INT NOT NULL CONSTRAINT [ScoringParameter_sortOrder_df] DEFAULT 0,
    CONSTRAINT [ScoringParameter_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ScoringRule] (
    [id] NVARCHAR(1000) NOT NULL,
    [parameterId] NVARCHAR(1000) NOT NULL,
    [field] NVARCHAR(1000) NOT NULL,
    [operator] NVARCHAR(1000) NOT NULL,
    [value] NVARCHAR(1000) NOT NULL,
    [score] INT NOT NULL,
    CONSTRAINT [ScoringRule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[DataProvisioningConfig] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [columns] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DataProvisioningConfig_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [DataProvisioningConfig_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [DataProvisioningConfig_providerId_name_key] UNIQUE NONCLUSTERED ([providerId],[name])
);

-- CreateTable
CREATE TABLE [dbo].[DataUpload] (
    [id] NVARCHAR(1000) NOT NULL,
    [configId] NVARCHAR(1000) NOT NULL,
    [fileName] NVARCHAR(1000) NOT NULL,
    [totalRows] INT NOT NULL,
    [acceptedRows] INT NOT NULL,
    [rejectedRows] INT NOT NULL,
    [rejections] NVARCHAR(max),
    [uploadedById] NVARCHAR(1000) NOT NULL,
    [uploadedBy] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DataUpload_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [DataUpload_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[BorrowerDataRow] (
    [id] NVARCHAR(1000) NOT NULL,
    [configId] NVARCHAR(1000) NOT NULL,
    [uploadId] NVARCHAR(1000) NOT NULL,
    [borrowerKey] NVARCHAR(1000) NOT NULL,
    [data] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [BorrowerDataRow_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BorrowerDataRow_configId_borrowerKey_key] UNIQUE NONCLUSTERED ([configId],[borrowerKey])
);

-- CreateTable
CREATE TABLE [dbo].[Borrower] (
    [id] NVARCHAR(1000) NOT NULL,
    [phoneNumber] NVARCHAR(1000) NOT NULL,
    [fullName] NVARCHAR(1000),
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [Borrower_status_df] DEFAULT 'ACTIVE',
    [isNpl] BIT NOT NULL CONSTRAINT [Borrower_isNpl_df] DEFAULT 0,
    [nplSince] DATETIME2,
    [mergedIntoId] NVARCHAR(1000),
    [firstSeenAt] DATETIME2 NOT NULL CONSTRAINT [Borrower_firstSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [Borrower_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Borrower_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Borrower_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Borrower_phoneNumber_key] UNIQUE NONCLUSTERED ([phoneNumber])
);

-- CreateTable
CREATE TABLE [dbo].[BorrowerPhone] (
    [id] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [phoneNumber] NVARCHAR(1000) NOT NULL,
    [isCurrent] BIT NOT NULL CONSTRAINT [BorrowerPhone_isCurrent_df] DEFAULT 0,
    [linkedBy] NVARCHAR(1000) NOT NULL CONSTRAINT [BorrowerPhone_linkedBy_df] DEFAULT 'REGISTRATION',
    [linkedAt] DATETIME2 NOT NULL CONSTRAINT [BorrowerPhone_linkedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [BorrowerPhone_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BorrowerPhone_phoneNumber_key] UNIQUE NONCLUSTERED ([phoneNumber])
);

-- CreateTable
CREATE TABLE [dbo].[BorrowerCoreBankingProfile] (
    [id] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [values] NVARCHAR(max) NOT NULL,
    [accountCount] INT NOT NULL CONSTRAINT [BorrowerCoreBankingProfile_accountCount_df] DEFAULT 0,
    [fetchedAt] DATETIME2,
    [attemptedAt] DATETIME2 NOT NULL,
    [lastError] NVARCHAR(1000),
    CONSTRAINT [BorrowerCoreBankingProfile_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BorrowerCoreBankingProfile_borrowerId_key] UNIQUE NONCLUSTERED ([borrowerId])
);

-- CreateTable
CREATE TABLE [dbo].[BorrowerAccount] (
    [id] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [accountNumber] NVARCHAR(1000) NOT NULL,
    [accountName] NVARCHAR(1000),
    [source] NVARCHAR(1000) NOT NULL CONSTRAINT [BorrowerAccount_source_df] DEFAULT 'CBS',
    [verifiedAt] DATETIME2 NOT NULL CONSTRAINT [BorrowerAccount_verifiedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [BorrowerAccount_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BorrowerAccount_borrowerId_accountNumber_key] UNIQUE NONCLUSTERED ([borrowerId],[accountNumber])
);

-- CreateTable
CREATE TABLE [dbo].[DocumentType] (
    [id] NVARCHAR(1000) NOT NULL,
    [scope] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000),
    [name] NVARCHAR(1000) NOT NULL,
    [description] NVARCHAR(300) NOT NULL CONSTRAINT [DocumentType_description_df] DEFAULT '',
    [kind] NVARCHAR(1000) NOT NULL CONSTRAINT [DocumentType_kind_df] DEFAULT 'FILE',
    [requiresExpiry] BIT NOT NULL CONSTRAINT [DocumentType_requiresExpiry_df] DEFAULT 0,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [DocumentType_status_df] DEFAULT 'ACTIVE',
    [sortOrder] INT NOT NULL CONSTRAINT [DocumentType_sortOrder_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DocumentType_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [DocumentType_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[BorrowerDocument] (
    [id] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [documentTypeId] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000),
    [version] INT NOT NULL,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [BorrowerDocument_status_df] DEFAULT 'PENDING',
    [fileName] NVARCHAR(1000),
    [mimeType] NVARCHAR(1000),
    [sizeBytes] INT,
    [sha256] NVARCHAR(1000),
    [storageName] NVARCHAR(1000),
    [value] NVARCHAR(500),
    [expiresOn] DATE,
    [submittedAt] DATETIME2 NOT NULL CONSTRAINT [BorrowerDocument_submittedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [reviewedById] NVARCHAR(1000),
    [reviewedByName] NVARCHAR(1000),
    [reviewedAt] DATETIME2,
    [reviewNote] NVARCHAR(1000),
    CONSTRAINT [BorrowerDocument_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [BorrowerDocument_borrowerId_documentTypeId_version_key] UNIQUE NONCLUSTERED ([borrowerId],[documentTypeId],[version])
);

-- CreateTable
CREATE TABLE [dbo].[LoanApplication] (
    [id] NVARCHAR(1000) NOT NULL,
    [applicationNo] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [productId] NVARCHAR(1000) NOT NULL,
    [requestedAmount] DECIMAL(18,2) NOT NULL,
    [approvedAmount] DECIMAL(18,2),
    [score] INT,
    [eligibleAmount] DECIMAL(18,2),
    [disbursementAccount] NVARCHAR(1000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [LoanApplication_status_df] DEFAULT 'SUBMITTED',
    [reviewNote] NVARCHAR(2000),
    [reviewedById] NVARCHAR(1000),
    [reviewedByName] NVARCHAR(1000),
    [reviewedAt] DATETIME2,
    [loanId] NVARCHAR(1000),
    [documentSnapshot] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LoanApplication_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [LoanApplication_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LoanApplication_applicationNo_key] UNIQUE NONCLUSTERED ([applicationNo])
);

-- CreateTable
CREATE TABLE [dbo].[ApplicationDocument] (
    [id] NVARCHAR(1000) NOT NULL,
    [applicationId] NVARCHAR(1000) NOT NULL,
    [documentKey] NVARCHAR(1000) NOT NULL,
    [fileName] NVARCHAR(1000) NOT NULL,
    [mimeType] NVARCHAR(1000) NOT NULL,
    [sizeBytes] INT NOT NULL,
    [sha256] NVARCHAR(1000) NOT NULL,
    [storageName] NVARCHAR(1000) NOT NULL,
    [uploadedAt] DATETIME2 NOT NULL CONSTRAINT [ApplicationDocument_uploadedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ApplicationDocument_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ApplicationDocument_storageName_key] UNIQUE NONCLUSTERED ([storageName]),
    CONSTRAINT [ApplicationDocument_applicationId_documentKey_key] UNIQUE NONCLUSTERED ([applicationId],[documentKey])
);

-- CreateTable
CREATE TABLE [dbo].[ApplicationAnswer] (
    [id] NVARCHAR(1000) NOT NULL,
    [applicationId] NVARCHAR(1000) NOT NULL,
    [documentKey] NVARCHAR(1000) NOT NULL,
    [value] NVARCHAR(500) NOT NULL,
    [answeredAt] DATETIME2 NOT NULL CONSTRAINT [ApplicationAnswer_answeredAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ApplicationAnswer_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ApplicationAnswer_applicationId_documentKey_key] UNIQUE NONCLUSTERED ([applicationId],[documentKey])
);

-- CreateTable
CREATE TABLE [dbo].[Loan] (
    [id] NVARCHAR(1000) NOT NULL,
    [loanNumber] NVARCHAR(1000) NOT NULL,
    [applicationId] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [productId] NVARCHAR(1000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL,
    [principalAmount] DECIMAL(18,2) NOT NULL,
    [terms] NVARCHAR(max) NOT NULL,
    [disbursementAccount] NVARCHAR(1000) NOT NULL,
    [disbursementDate] DATE,
    [maturityDate] DATE,
    [accruedThrough] DATE,
    [principalOutstanding] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_principalOutstanding_df] DEFAULT 0,
    [interestOutstanding] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_interestOutstanding_df] DEFAULT 0,
    [feeOutstanding] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_feeOutstanding_df] DEFAULT 0,
    [penaltyOutstanding] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_penaltyOutstanding_df] DEFAULT 0,
    [taxOutstanding] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_taxOutstanding_df] DEFAULT 0,
    [creditBalance] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_creditBalance_df] DEFAULT 0,
    [interestAccrued] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_interestAccrued_df] DEFAULT 0,
    [feeCharged] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_feeCharged_df] DEFAULT 0,
    [penaltyAccrued] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_penaltyAccrued_df] DEFAULT 0,
    [taxAccrued] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_taxAccrued_df] DEFAULT 0,
    [principalPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_principalPaid_df] DEFAULT 0,
    [interestPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_interestPaid_df] DEFAULT 0,
    [feePaid] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_feePaid_df] DEFAULT 0,
    [penaltyPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_penaltyPaid_df] DEFAULT 0,
    [taxPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_taxPaid_df] DEFAULT 0,
    [writtenOff] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_writtenOff_df] DEFAULT 0,
    [overduePrincipal] DECIMAL(18,2) NOT NULL CONSTRAINT [Loan_overduePrincipal_df] DEFAULT 0,
    [daysPastDue] INT NOT NULL CONSTRAINT [Loan_daysPastDue_df] DEFAULT 0,
    [maxDaysPastDue] INT NOT NULL CONSTRAINT [Loan_maxDaysPastDue_df] DEFAULT 0,
    [score] INT,
    [repaymentBehavior] NVARCHAR(1000),
    [closedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Loan_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Loan_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Loan_loanNumber_key] UNIQUE NONCLUSTERED ([loanNumber])
);

-- CreateTable
CREATE TABLE [dbo].[LoanInstallment] (
    [id] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000) NOT NULL,
    [number] INT NOT NULL,
    [dueDate] DATE NOT NULL,
    [principalDue] DECIMAL(18,2) NOT NULL,
    [principalPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [LoanInstallment_principalPaid_df] DEFAULT 0,
    [penaltyAccrued] DECIMAL(18,2) NOT NULL CONSTRAINT [LoanInstallment_penaltyAccrued_df] DEFAULT 0,
    [penaltyPaid] DECIMAL(18,2) NOT NULL CONSTRAINT [LoanInstallment_penaltyPaid_df] DEFAULT 0,
    [settledAt] DATETIME2,
    CONSTRAINT [LoanInstallment_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LoanInstallment_loanId_number_key] UNIQUE NONCLUSTERED ([loanId],[number])
);

-- CreateTable
CREATE TABLE [dbo].[DisbursementAttempt] (
    [id] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000) NOT NULL,
    [attemptNo] INT NOT NULL,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [DisbursementAttempt_status_df] DEFAULT 'PENDING',
    [requestId] NVARCHAR(1000) NOT NULL,
    [creditAccount] NVARCHAR(1000) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [providerCode] NVARCHAR(1000) NOT NULL,
    [cbsReference] NVARCHAR(1000),
    [httpStatus] INT,
    [responseBody] NVARCHAR(4000),
    [errorMessage] NVARCHAR(1000),
    [resolvedById] NVARCHAR(1000),
    [resolutionNote] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [DisbursementAttempt_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [completedAt] DATETIME2,
    CONSTRAINT [DisbursementAttempt_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [DisbursementAttempt_requestId_key] UNIQUE NONCLUSTERED ([requestId]),
    CONSTRAINT [DisbursementAttempt_loanId_attemptNo_key] UNIQUE NONCLUSTERED ([loanId],[attemptNo])
);

-- CreateTable
CREATE TABLE [dbo].[PaymentIntent] (
    [id] NVARCHAR(1000) NOT NULL,
    [transactionId] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [channel] NVARCHAR(1000) NOT NULL CONSTRAINT [PaymentIntent_channel_df] DEFAULT 'SUPERAPP',
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [PaymentIntent_status_df] DEFAULT 'PENDING',
    [transactionTime] NVARCHAR(1000) NOT NULL,
    [collectionAccountNo] NVARCHAR(1000),
    [gatewayReference] NVARCHAR(1000),
    [failureReason] NVARCHAR(1000),
    [callbackPayload] NVARCHAR(max),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PaymentIntent_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [completedAt] DATETIME2,
    CONSTRAINT [PaymentIntent_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [PaymentIntent_transactionId_key] UNIQUE NONCLUSTERED ([transactionId])
);

-- CreateTable
CREATE TABLE [dbo].[Repayment] (
    [id] NVARCHAR(1000) NOT NULL,
    [receiptNo] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [valueDate] DATE NOT NULL,
    [receivedAt] DATETIME2 NOT NULL CONSTRAINT [Repayment_receivedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [channel] NVARCHAR(1000) NOT NULL,
    [paymentIntentId] NVARCHAR(1000),
    [externalReference] NVARCHAR(1000),
    [principalPortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_principalPortion_df] DEFAULT 0,
    [interestPortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_interestPortion_df] DEFAULT 0,
    [feePortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_feePortion_df] DEFAULT 0,
    [penaltyPortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_penaltyPortion_df] DEFAULT 0,
    [taxPortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_taxPortion_df] DEFAULT 0,
    [excessPortion] DECIMAL(18,2) NOT NULL CONSTRAINT [Repayment_excessPortion_df] DEFAULT 0,
    [allocation] NVARCHAR(max) NOT NULL,
    [journalId] NVARCHAR(1000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [Repayment_status_df] DEFAULT 'POSTED',
    [reversedAt] DATETIME2,
    [reversalJournalId] NVARCHAR(1000),
    [reversalReason] NVARCHAR(1000),
    [createdById] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Repayment_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Repayment_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Repayment_receiptNo_key] UNIQUE NONCLUSTERED ([receiptNo]),
    CONSTRAINT [Repayment_journalId_key] UNIQUE NONCLUSTERED ([journalId])
);

-- CreateTable
CREATE TABLE [dbo].[LedgerAccount] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [code] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(1000) NOT NULL,
    [type] NVARCHAR(1000) NOT NULL,
    [systemKey] NVARCHAR(1000) NOT NULL,
    [balance] DECIMAL(18,2) NOT NULL CONSTRAINT [LedgerAccount_balance_df] DEFAULT 0,
    [isActive] BIT NOT NULL CONSTRAINT [LedgerAccount_isActive_df] DEFAULT 1,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LedgerAccount_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [LedgerAccount_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LedgerAccount_providerId_code_key] UNIQUE NONCLUSTERED ([providerId],[code]),
    CONSTRAINT [LedgerAccount_providerId_systemKey_key] UNIQUE NONCLUSTERED ([providerId],[systemKey])
);

-- CreateTable
CREATE TABLE [dbo].[JournalEntry] (
    [id] NVARCHAR(1000) NOT NULL,
    [journalNo] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000),
    [businessDate] DATE NOT NULL,
    [type] NVARCHAR(1000) NOT NULL,
    [description] NVARCHAR(500) NOT NULL,
    [idempotencyKey] NVARCHAR(1000) NOT NULL,
    [totalAmount] DECIMAL(18,2) NOT NULL,
    [reversalOfId] NVARCHAR(1000),
    [createdById] NVARCHAR(1000) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [JournalEntry_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [JournalEntry_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [JournalEntry_journalNo_key] UNIQUE NONCLUSTERED ([journalNo]),
    CONSTRAINT [JournalEntry_idempotencyKey_key] UNIQUE NONCLUSTERED ([idempotencyKey])
);

-- CreateTable
CREATE TABLE [dbo].[LedgerLine] (
    [id] NVARCHAR(1000) NOT NULL,
    [journalId] NVARCHAR(1000) NOT NULL,
    [accountId] NVARCHAR(1000) NOT NULL,
    [debit] DECIMAL(18,2) NOT NULL CONSTRAINT [LedgerLine_debit_df] DEFAULT 0,
    [credit] DECIMAL(18,2) NOT NULL CONSTRAINT [LedgerLine_credit_df] DEFAULT 0,
    [businessDate] DATE NOT NULL,
    [loanId] NVARCHAR(1000),
    [memo] NVARCHAR(200),
    CONSTRAINT [LedgerLine_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[NotificationTemplate] (
    [code] NVARCHAR(1000) NOT NULL,
    [bodyEn] NVARCHAR(1000) NOT NULL,
    [bodyAm] NVARCHAR(1000),
    [active] BIT NOT NULL CONSTRAINT [NotificationTemplate_active_df] DEFAULT 1,
    [updatedById] NVARCHAR(1000),
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [NotificationTemplate_pkey] PRIMARY KEY CLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[NotificationLog] (
    [id] NVARCHAR(1000) NOT NULL,
    [recipient] NVARCHAR(1000) NOT NULL,
    [template] NVARCHAR(1000) NOT NULL,
    [body] NVARCHAR(2000) NOT NULL,
    [status] NVARCHAR(1000) NOT NULL,
    [error] NVARCHAR(1000),
    [entity] NVARCHAR(1000),
    [entityId] NVARCHAR(1000),
    [providerId] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [NotificationLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [NotificationLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_roleId_idx] ON [dbo].[User]([roleId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [User_providerId_idx] ON [dbo].[User]([providerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Session_userId_idx] ON [dbo].[Session]([userId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Session_jti_idx] ON [dbo].[Session]([jti]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_actorId_idx] ON [dbo].[AuditLog]([actorId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_action_idx] ON [dbo].[AuditLog]([action]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_entity_entityId_idx] ON [dbo].[AuditLog]([entity], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_createdAt_idx] ON [dbo].[AuditLog]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PendingChange_status_idx] ON [dbo].[PendingChange]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PendingChange_entityType_entityId_idx] ON [dbo].[PendingChange]([entityType], [entityId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PendingChange_createdById_idx] ON [dbo].[PendingChange]([createdById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PendingChange_decidedById_idx] ON [dbo].[PendingChange]([decidedById]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanProduct_eligibilityListId_idx] ON [dbo].[LoanProduct]([eligibilityListId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [EligibilityListEntry_phoneNumber_idx] ON [dbo].[EligibilityListEntry]([phoneNumber]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanAmountTier_productId_idx] ON [dbo].[LoanAmountTier]([productId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ScoringParameter_providerId_idx] ON [dbo].[ScoringParameter]([providerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DataUpload_configId_idx] ON [dbo].[DataUpload]([configId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDataRow_borrowerKey_idx] ON [dbo].[BorrowerDataRow]([borrowerKey]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDataRow_uploadId_idx] ON [dbo].[BorrowerDataRow]([uploadId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Borrower_status_idx] ON [dbo].[Borrower]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Borrower_isNpl_idx] ON [dbo].[Borrower]([isNpl]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Borrower_mergedIntoId_idx] ON [dbo].[Borrower]([mergedIntoId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerPhone_borrowerId_idx] ON [dbo].[BorrowerPhone]([borrowerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerPhone_isCurrent_idx] ON [dbo].[BorrowerPhone]([isCurrent]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DocumentType_scope_status_idx] ON [dbo].[DocumentType]([scope], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DocumentType_providerId_idx] ON [dbo].[DocumentType]([providerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDocument_status_providerId_idx] ON [dbo].[BorrowerDocument]([status], [providerId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDocument_borrowerId_status_idx] ON [dbo].[BorrowerDocument]([borrowerId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDocument_sha256_idx] ON [dbo].[BorrowerDocument]([sha256]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [BorrowerDocument_expiresOn_idx] ON [dbo].[BorrowerDocument]([expiresOn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanApplication_borrowerId_status_idx] ON [dbo].[LoanApplication]([borrowerId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanApplication_providerId_status_idx] ON [dbo].[LoanApplication]([providerId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanApplication_productId_idx] ON [dbo].[LoanApplication]([productId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_borrowerId_status_idx] ON [dbo].[Loan]([borrowerId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_providerId_status_idx] ON [dbo].[Loan]([providerId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_productId_idx] ON [dbo].[Loan]([productId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_status_accruedThrough_idx] ON [dbo].[Loan]([status], [accruedThrough]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Loan_applicationId_idx] ON [dbo].[Loan]([applicationId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LoanInstallment_dueDate_idx] ON [dbo].[LoanInstallment]([dueDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DisbursementAttempt_status_idx] ON [dbo].[DisbursementAttempt]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PaymentIntent_loanId_status_idx] ON [dbo].[PaymentIntent]([loanId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PaymentIntent_status_createdAt_idx] ON [dbo].[PaymentIntent]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Repayment_loanId_idx] ON [dbo].[Repayment]([loanId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Repayment_valueDate_idx] ON [dbo].[Repayment]([valueDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Repayment_paymentIntentId_idx] ON [dbo].[Repayment]([paymentIntentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_providerId_businessDate_idx] ON [dbo].[JournalEntry]([providerId], [businessDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_loanId_idx] ON [dbo].[JournalEntry]([loanId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_type_businessDate_idx] ON [dbo].[JournalEntry]([type], [businessDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [JournalEntry_reversalOfId_idx] ON [dbo].[JournalEntry]([reversalOfId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LedgerLine_accountId_businessDate_idx] ON [dbo].[LedgerLine]([accountId], [businessDate]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LedgerLine_journalId_idx] ON [dbo].[LedgerLine]([journalId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LedgerLine_loanId_idx] ON [dbo].[LedgerLine]([loanId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationLog_recipient_idx] ON [dbo].[NotificationLog]([recipient]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationLog_createdAt_idx] ON [dbo].[NotificationLog]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationLog_status_createdAt_idx] ON [dbo].[NotificationLog]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationLog_providerId_createdAt_idx] ON [dbo].[NotificationLog]([providerId], [createdAt]);

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_roleId_fkey] FOREIGN KEY ([roleId]) REFERENCES [dbo].[Role]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[User] ADD CONSTRAINT [User_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Session] ADD CONSTRAINT [Session_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[PendingChange] ADD CONSTRAINT [PendingChange_createdById_fkey] FOREIGN KEY ([createdById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PendingChange] ADD CONSTRAINT [PendingChange_decidedById_fkey] FOREIGN KEY ([decidedById]) REFERENCES [dbo].[User]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanProduct] ADD CONSTRAINT [LoanProduct_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanProduct] ADD CONSTRAINT [LoanProduct_eligibilityListId_fkey] FOREIGN KEY ([eligibilityListId]) REFERENCES [dbo].[EligibilityList]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[EligibilityList] ADD CONSTRAINT [EligibilityList_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[EligibilityListEntry] ADD CONSTRAINT [EligibilityListEntry_listId_fkey] FOREIGN KEY ([listId]) REFERENCES [dbo].[EligibilityList]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[LoanAmountTier] ADD CONSTRAINT [LoanAmountTier_productId_fkey] FOREIGN KEY ([productId]) REFERENCES [dbo].[LoanProduct]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[TermsVersion] ADD CONSTRAINT [TermsVersion_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TermsAcceptance] ADD CONSTRAINT [TermsAcceptance_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[TermsAcceptance] ADD CONSTRAINT [TermsAcceptance_termsId_fkey] FOREIGN KEY ([termsId]) REFERENCES [dbo].[TermsVersion]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ScoringParameter] ADD CONSTRAINT [ScoringParameter_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ScoringRule] ADD CONSTRAINT [ScoringRule_parameterId_fkey] FOREIGN KEY ([parameterId]) REFERENCES [dbo].[ScoringParameter]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[DataProvisioningConfig] ADD CONSTRAINT [DataProvisioningConfig_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[DataUpload] ADD CONSTRAINT [DataUpload_configId_fkey] FOREIGN KEY ([configId]) REFERENCES [dbo].[DataProvisioningConfig]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerDataRow] ADD CONSTRAINT [BorrowerDataRow_configId_fkey] FOREIGN KEY ([configId]) REFERENCES [dbo].[DataProvisioningConfig]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerDataRow] ADD CONSTRAINT [BorrowerDataRow_uploadId_fkey] FOREIGN KEY ([uploadId]) REFERENCES [dbo].[DataUpload]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerPhone] ADD CONSTRAINT [BorrowerPhone_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerCoreBankingProfile] ADD CONSTRAINT [BorrowerCoreBankingProfile_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerAccount] ADD CONSTRAINT [BorrowerAccount_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[DocumentType] ADD CONSTRAINT [DocumentType_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerDocument] ADD CONSTRAINT [BorrowerDocument_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[BorrowerDocument] ADD CONSTRAINT [BorrowerDocument_documentTypeId_fkey] FOREIGN KEY ([documentTypeId]) REFERENCES [dbo].[DocumentType]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanApplication] ADD CONSTRAINT [LoanApplication_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanApplication] ADD CONSTRAINT [LoanApplication_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanApplication] ADD CONSTRAINT [LoanApplication_productId_fkey] FOREIGN KEY ([productId]) REFERENCES [dbo].[LoanProduct]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ApplicationDocument] ADD CONSTRAINT [ApplicationDocument_applicationId_fkey] FOREIGN KEY ([applicationId]) REFERENCES [dbo].[LoanApplication]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[ApplicationAnswer] ADD CONSTRAINT [ApplicationAnswer_applicationId_fkey] FOREIGN KEY ([applicationId]) REFERENCES [dbo].[LoanApplication]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_applicationId_fkey] FOREIGN KEY ([applicationId]) REFERENCES [dbo].[LoanApplication]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Loan] ADD CONSTRAINT [Loan_productId_fkey] FOREIGN KEY ([productId]) REFERENCES [dbo].[LoanProduct]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LoanInstallment] ADD CONSTRAINT [LoanInstallment_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[DisbursementAttempt] ADD CONSTRAINT [DisbursementAttempt_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PaymentIntent] ADD CONSTRAINT [PaymentIntent_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[PaymentIntent] ADD CONSTRAINT [PaymentIntent_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Repayment] ADD CONSTRAINT [Repayment_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Repayment] ADD CONSTRAINT [Repayment_paymentIntentId_fkey] FOREIGN KEY ([paymentIntentId]) REFERENCES [dbo].[PaymentIntent]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[Repayment] ADD CONSTRAINT [Repayment_journalId_fkey] FOREIGN KEY ([journalId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LedgerAccount] ADD CONSTRAINT [LedgerAccount_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalEntry] ADD CONSTRAINT [JournalEntry_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalEntry] ADD CONSTRAINT [JournalEntry_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[JournalEntry] ADD CONSTRAINT [JournalEntry_reversalOfId_fkey] FOREIGN KEY ([reversalOfId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LedgerLine] ADD CONSTRAINT [LedgerLine_journalId_fkey] FOREIGN KEY ([journalId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[LedgerLine] ADD CONSTRAINT [LedgerLine_accountId_fkey] FOREIGN KEY ([accountId]) REFERENCES [dbo].[LedgerAccount]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Human-readable document numbers (LN-000123, AP-000123, RC-0000123, JE-00000123).
-- Sequences never block; a rolled-back transaction leaves a harmless gap.
IF OBJECT_ID(N'dbo.seq_loan_no', N'SO') IS NULL EXEC(N'CREATE SEQUENCE dbo.seq_loan_no AS BIGINT START WITH 1 INCREMENT BY 1 CACHE 20');
IF OBJECT_ID(N'dbo.seq_application_no', N'SO') IS NULL EXEC(N'CREATE SEQUENCE dbo.seq_application_no AS BIGINT START WITH 1 INCREMENT BY 1 CACHE 20');
IF OBJECT_ID(N'dbo.seq_receipt_no', N'SO') IS NULL EXEC(N'CREATE SEQUENCE dbo.seq_receipt_no AS BIGINT START WITH 1 INCREMENT BY 1 CACHE 20');
IF OBJECT_ID(N'dbo.seq_journal_no', N'SO') IS NULL EXEC(N'CREATE SEQUENCE dbo.seq_journal_no AS BIGINT START WITH 1 INCREMENT BY 1 CACHE 20');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

