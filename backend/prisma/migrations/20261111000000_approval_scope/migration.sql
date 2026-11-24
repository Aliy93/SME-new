-- Maker-checker requests can belong to one slice of the data (a lending provider):
-- a checker confined to another slice never sees them.
BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[approval_requests] ADD [scope] NVARCHAR(200);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_requests_scope_status_idx] ON [dbo].[approval_requests]([scope], [status]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

