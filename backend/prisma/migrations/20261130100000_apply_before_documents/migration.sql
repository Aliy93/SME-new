-- Applying while documents are still being checked.
--
-- A borrower may now send an application while some of their documents wait
-- for review: it waits as AWAITING_DOCUMENTS and becomes a loan (or goes to a
-- loan officer) by itself once they are approved, but only on the terms the
-- borrower agreed to, which `agreedTerms` keeps. A document type may also be
-- asked only by products lending more than a set amount (`askAboveAmount`).
--
-- Additive: two nullable columns, no existing row is changed. The status
-- column is free text, so the new statuses need no change to it.

BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[LoanApplication] ADD [agreedTerms] NVARCHAR(max);

-- AlterTable
ALTER TABLE [dbo].[DocumentType] ADD [askAboveAmount] DECIMAL(18,2);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
