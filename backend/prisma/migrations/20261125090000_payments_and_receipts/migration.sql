BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[DisbursementAttempt] ADD [returnReference] NVARCHAR(100),
[returnedAt] DATETIME2;

-- AlterTable
ALTER TABLE [dbo].[PaymentIntent] ADD [failureCode] NVARCHAR(40),
[reportedAmount] DECIMAL(18,2),
[settledById] NVARCHAR(1000),
[settlementNote] NVARCHAR(500);

-- AlterTable
ALTER TABLE [dbo].[Repayment] ADD [giveBack] NVARCHAR(max),
[giveBackJournalId] NVARCHAR(1000),
[note] NVARCHAR(500),
[paymentSource] NVARCHAR(20),
[referenceKey] NVARCHAR(100);

-- CreateTable
CREATE TABLE [dbo].[RepaymentEvidence] (
    [id] NVARCHAR(1000) NOT NULL,
    [loanId] NVARCHAR(1000) NOT NULL,
    [repaymentId] NVARCHAR(1000),
    [fileName] NVARCHAR(200) NOT NULL,
    [mimeType] NVARCHAR(100) NOT NULL,
    [sizeBytes] INT NOT NULL,
    [sha256] NVARCHAR(64) NOT NULL,
    [storageName] NVARCHAR(60) NOT NULL,
    [uploadedById] NVARCHAR(64) NOT NULL,
    [uploadedAt] DATETIME2 NOT NULL CONSTRAINT [RepaymentEvidence_uploadedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [RepaymentEvidence_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RepaymentEvidence_loanId_idx] ON [dbo].[RepaymentEvidence]([loanId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RepaymentEvidence_repaymentId_idx] ON [dbo].[RepaymentEvidence]([repaymentId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RepaymentEvidence_uploadedAt_idx] ON [dbo].[RepaymentEvidence]([uploadedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Repayment_referenceKey_idx] ON [dbo].[Repayment]([referenceKey]);

-- AddForeignKey
ALTER TABLE [dbo].[RepaymentEvidence] ADD CONSTRAINT [RepaymentEvidence_loanId_fkey] FOREIGN KEY ([loanId]) REFERENCES [dbo].[Loan]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[RepaymentEvidence] ADD CONSTRAINT [RepaymentEvidence_repaymentId_fkey] FOREIGN KEY ([repaymentId]) REFERENCES [dbo].[Repayment]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- One reference is one receipt, whatever the channel: the references already
-- recorded, without case or spaces (EXEC: the column is new in this batch).
EXEC(N'UPDATE [dbo].[Repayment]
  SET [referenceKey] = LEFT(UPPER(REPLACE([externalReference], N'' '', N'''')), 100)
  WHERE [externalReference] IS NOT NULL');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

