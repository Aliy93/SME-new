BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[StaffEmailTemplate] (
    [code] NVARCHAR(60) NOT NULL,
    [subject] NVARCHAR(200) NOT NULL,
    [body] NVARCHAR(2000) NOT NULL,
    [active] BIT NOT NULL CONSTRAINT [StaffEmailTemplate_active_df] DEFAULT 1,
    [updatedById] NVARCHAR(1000),
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [StaffEmailTemplate_pkey] PRIMARY KEY CLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[StaffEmailLog] (
    [id] NVARCHAR(1000) NOT NULL,
    [recipient] NVARCHAR(254) NOT NULL,
    [recipientName] NVARCHAR(200),
    [template] NVARCHAR(60) NOT NULL,
    [subject] NVARCHAR(300) NOT NULL,
    [body] NVARCHAR(2000) NOT NULL,
    [status] NVARCHAR(20) NOT NULL,
    [error] NVARCHAR(1000),
    [entity] NVARCHAR(60),
    [entityId] NVARCHAR(64),
    [providerId] NVARCHAR(1000),
    [branchCode] NVARCHAR(64),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [StaffEmailLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [StaffEmailLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [StaffEmailLog_createdAt_idx] ON [dbo].[StaffEmailLog]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [StaffEmailLog_status_createdAt_idx] ON [dbo].[StaffEmailLog]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [StaffEmailLog_providerId_createdAt_idx] ON [dbo].[StaffEmailLog]([providerId], [createdAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

