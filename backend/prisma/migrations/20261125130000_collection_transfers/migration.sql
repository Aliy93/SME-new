BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[CollectionTransfer] (
    [id] NVARCHAR(1000) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [component] NVARCHAR(20) NOT NULL,
    [amount] DECIMAL(18,2) NOT NULL,
    [reference] NVARCHAR(100) NOT NULL,
    [referenceKey] NVARCHAR(160) NOT NULL,
    [fromAccount] NVARCHAR(60),
    [toAccount] NVARCHAR(60),
    [transferDate] DATE NOT NULL,
    [note] NVARCHAR(500),
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [CollectionTransfer_status_df] DEFAULT 'POSTED',
    [journalId] NVARCHAR(1000) NOT NULL,
    [requestedBy] NVARCHAR(64) NOT NULL,
    [approvedBy] NVARCHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CollectionTransfer_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [reversalJournalNo] NVARCHAR(40),
    [reversalReason] NVARCHAR(500),
    [reversedBy] NVARCHAR(64),
    [reversedAt] DATETIME2,
    CONSTRAINT [CollectionTransfer_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CollectionTransfer_referenceKey_key] UNIQUE NONCLUSTERED ([referenceKey]),
    CONSTRAINT [CollectionTransfer_journalId_key] UNIQUE NONCLUSTERED ([journalId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [CollectionTransfer_providerId_createdAt_idx] ON [dbo].[CollectionTransfer]([providerId], [createdAt]);

-- AddForeignKey
ALTER TABLE [dbo].[CollectionTransfer] ADD CONSTRAINT [CollectionTransfer_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[CollectionTransfer] ADD CONSTRAINT [CollectionTransfer_journalId_fkey] FOREIGN KEY ([journalId]) REFERENCES [dbo].[JournalEntry]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- The books of the providers that are already there get the new accounts.
-- They start at zero: what was collected before today was not set aside.
INSERT INTO [dbo].[LedgerAccount] ([id], [providerId], [code], [name], [type], [systemKey], [balance], [isActive], [createdAt], [updatedAt])
SELECT LOWER(CONVERT(NVARCHAR(36), NEWID())), p.[id], a.[code], a.[name], a.[type], a.[systemKey], 0, 1, SYSUTCDATETIME(), SYSUTCDATETIME()
FROM [dbo].[LoanProvider] p
CROSS JOIN (VALUES
    (N'2300', N'Collected interest to transfer', N'LIABILITY', N'COLLECTED_INTEREST'),
    (N'2310', N'Collected service fees to transfer', N'LIABILITY', N'COLLECTED_FEE'),
    (N'2320', N'Collected penalties to transfer', N'LIABILITY', N'COLLECTED_PENALTY'),
    (N'3100', N'Collected income set aside', N'EQUITY', N'COLLECTED_INCOME')
) AS a([code], [name], [type], [systemKey])
WHERE EXISTS (SELECT 1 FROM [dbo].[LedgerAccount] x WHERE x.[providerId] = p.[id] AND x.[systemKey] = N'CASH')
  AND NOT EXISTS (SELECT 1 FROM [dbo].[LedgerAccount] x WHERE x.[providerId] = p.[id] AND (x.[systemKey] = a.[systemKey] OR x.[code] = a.[code]));

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
