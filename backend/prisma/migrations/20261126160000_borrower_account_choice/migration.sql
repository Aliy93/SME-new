-- The account a borrower chooses.
--
-- A borrower with several accounts picks one in the app: loans are paid into
-- it and credit scoring reads its bank records only (gebeya-new's model). The
-- scoring figures remember which account they were read from, so choosing
-- another one has them read again. Additive: no existing row is changed, and
-- until a borrower chooses, scoring reads every account as before.

BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[BorrowerCoreBankingProfile] ADD [basis] NVARCHAR(34);

-- AlterTable
ALTER TABLE [dbo].[BorrowerAccount] ADD [chosenAt] DATETIME2;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
