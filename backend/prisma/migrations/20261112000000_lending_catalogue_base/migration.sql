BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[DataProvisioningConfig] ADD [createdBy] NVARCHAR(64),
[deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[updatedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [DataProvisioningConfig_version_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[DocumentType] ADD [createdBy] NVARCHAR(64),
[deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[updatedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [DocumentType_version_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[EligibilityList] ADD [deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [EligibilityList_version_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[LoanProduct] ADD [createdBy] NVARCHAR(64),
[deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[updatedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [LoanProduct_version_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[LoanProvider] ADD [createdBy] NVARCHAR(64),
[deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[updatedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [LoanProvider_version_df] DEFAULT 1;

-- AlterTable
ALTER TABLE [dbo].[TaxRule] ADD [createdBy] NVARCHAR(64),
[deletedAt] DATETIME2,
[deletedBy] NVARCHAR(64),
[updatedBy] NVARCHAR(64),
[version] INT NOT NULL CONSTRAINT [TaxRule_version_df] DEFAULT 1;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH


-- SME's runtime settings, carried into AppCore's settings table (JSON values),
-- under the keys SME used. A key AppCore already holds is left as it is.
-- platform.currency becomes AppCore's format.currencyCode.
INSERT INTO [dbo].[settings] ([key], [value], [updated_at], [updated_by])
SELECT
  CASE WHEN s.[key] = N'platform.currency' THEN N'format.currencyCode' ELSE s.[key] END,
  CASE
    WHEN s.[key] IN (N'lending.applicationsEnabled', N'lending.linkPhoneByVerifiedAccount',
                     N'lending.refuseAfterWriteOff', N'lending.disbursementsEnabled',
                     N'notifications.enabled', N'security.requireApprovalForSettings')
      THEN s.[value]
    WHEN s.[key] IN (N'lending.maxOpenLoansPerBorrower', N'payments.pendingTimeoutMinutes',
                     N'notifications.reminderDaysBefore', N'notifications.reminderHour',
                     N'notifications.documentExpiryDays')
      THEN CAST(TRY_CONVERT(INT, s.[value]) AS NVARCHAR(20))
    ELSE N'"' + STRING_ESCAPE(s.[value], 'json') + N'"'
  END,
  s.[updatedAt],
  LEFT(s.[updatedById], 64)
FROM [dbo].[SystemSetting] s
WHERE s.[key] IN (
    N'platform.name', N'platform.logo', N'platform.supportPhone', N'platform.currency',
    N'lending.applicationsEnabled', N'lending.linkPhoneByVerifiedAccount',
    N'lending.refuseAfterWriteOff', N'lending.disbursementsEnabled',
    N'lending.maxOpenLoansPerBorrower', N'payments.pendingTimeoutMinutes',
    N'notifications.enabled', N'notifications.language', N'notifications.reminderDaysBefore',
    N'notifications.reminderHour', N'notifications.documentExpiryDays',
    N'security.requireApprovalForSettings')
  AND NOT (s.[key] = N'platform.logo' AND LTRIM(RTRIM(s.[value])) = N'')
  AND NOT (s.[key] IN (N'lending.applicationsEnabled', N'lending.linkPhoneByVerifiedAccount',
                       N'lending.refuseAfterWriteOff', N'lending.disbursementsEnabled',
                       N'notifications.enabled', N'security.requireApprovalForSettings')
           AND s.[value] NOT IN (N'true', N'false'))
  AND NOT (s.[key] IN (N'lending.maxOpenLoansPerBorrower', N'payments.pendingTimeoutMinutes',
                       N'notifications.reminderDaysBefore', N'notifications.reminderHour',
                       N'notifications.documentExpiryDays')
           AND TRY_CONVERT(INT, s.[value]) IS NULL)
  AND NOT EXISTS (
    SELECT 1 FROM [dbo].[settings] t
    WHERE t.[key] = CASE WHEN s.[key] = N'platform.currency' THEN N'format.currencyCode' ELSE s.[key] END
  );
