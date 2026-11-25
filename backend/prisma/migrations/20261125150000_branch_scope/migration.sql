-- Branch and district scope.
--
-- A borrower belongs to the branch core banking names (or staff set); their
-- applications, loans, repayments and documents belong to it through them.
-- Staff may be confined to branches and districts. A maker–checker request may
-- belong to several slices (a provider and a branch), so its scope becomes rows.

BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Borrower] ADD [branchCode] NVARCHAR(64),
[branchSource] NVARCHAR(10),
[branchAskedAt] DATETIME2;

-- CreateTable
CREATE TABLE [dbo].[LendingStaffUnit] (
    [userId] VARCHAR(64) NOT NULL,
    [kind] NVARCHAR(10) NOT NULL,
    [code] NVARCHAR(64) NOT NULL,
    [updatedById] VARCHAR(64),
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [LendingStaffUnit_updatedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LendingStaffUnit_pkey] PRIMARY KEY CLUSTERED ([userId],[kind],[code])
);

-- CreateTable
CREATE TABLE [dbo].[approval_request_scopes] (
    [request_id] VARCHAR(36) NOT NULL,
    [entry] NVARCHAR(200) NOT NULL,
    CONSTRAINT [approval_request_scopes_pkey] PRIMARY KEY CLUSTERED ([request_id],[entry])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Borrower_branchCode_idx] ON [dbo].[Borrower]([branchCode]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LendingStaffUnit_kind_code_idx] ON [dbo].[LendingStaffUnit]([kind], [code]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_request_scopes_entry_idx] ON [dbo].[approval_request_scopes]([entry]);

-- AddForeignKey
ALTER TABLE [dbo].[approval_request_scopes] ADD CONSTRAINT [approval_request_scopes_request_id_fkey] FOREIGN KEY ([request_id]) REFERENCES [dbo].[approval_requests]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- The scopes recorded so far.
INSERT INTO [dbo].[approval_request_scopes] ([request_id], [entry])
SELECT [id], [scope] FROM [dbo].[approval_requests] WHERE [scope] IS NOT NULL;

-- DropIndex
DROP INDEX [approval_requests_scope_status_idx] ON [dbo].[approval_requests];

-- AlterTable
ALTER TABLE [dbo].[approval_requests] DROP COLUMN [scope];

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
