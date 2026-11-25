BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Borrower] ADD [offersOptOutAt] DATETIME2;

-- CreateTable
CREATE TABLE [dbo].[SmsCampaign] (
    [id] NVARCHAR(1000) NOT NULL,
    [name] NVARCHAR(120) NOT NULL,
    [purpose] NVARCHAR(20) NOT NULL,
    [providerId] NVARCHAR(1000),
    [audience] NVARCHAR(max) NOT NULL,
    [bodyEn] NVARCHAR(1000) NOT NULL,
    [bodyAm] NVARCHAR(1000) NOT NULL,
    [startOn] DATE NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [SmsCampaign_status_df] DEFAULT 'DRAFT',
    [version] INT NOT NULL CONSTRAINT [SmsCampaign_version_df] DEFAULT 1,
    [createdById] NVARCHAR(64) NOT NULL,
    [createdBy] NVARCHAR(64) NOT NULL,
    [approvedBy] NVARCHAR(64),
    [approvedAt] DATETIME2,
    [completedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SmsCampaign_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [SmsCampaign_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SmsCampaignRecipient] (
    [id] NVARCHAR(1000) NOT NULL,
    [campaignId] NVARCHAR(1000) NOT NULL,
    [borrowerId] NVARCHAR(1000) NOT NULL,
    [phoneNumber] NVARCHAR(20) NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [SmsCampaignRecipient_status_df] DEFAULT 'QUEUED',
    [error] NVARCHAR(500),
    [claimedAt] DATETIME2,
    [sentAt] DATETIME2,
    CONSTRAINT [SmsCampaignRecipient_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [SmsCampaignRecipient_campaignId_borrowerId_key] UNIQUE NONCLUSTERED ([campaignId],[borrowerId]),
    CONSTRAINT [SmsCampaignRecipient_campaignId_phoneNumber_key] UNIQUE NONCLUSTERED ([campaignId],[phoneNumber])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SmsCampaign_status_startOn_idx] ON [dbo].[SmsCampaign]([status], [startOn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SmsCampaign_providerId_createdAt_idx] ON [dbo].[SmsCampaign]([providerId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SmsCampaignRecipient_campaignId_status_idx] ON [dbo].[SmsCampaignRecipient]([campaignId], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SmsCampaignRecipient_claimedAt_idx] ON [dbo].[SmsCampaignRecipient]([claimedAt]);

-- AddForeignKey
ALTER TABLE [dbo].[SmsCampaign] ADD CONSTRAINT [SmsCampaign_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SmsCampaignRecipient] ADD CONSTRAINT [SmsCampaignRecipient_campaignId_fkey] FOREIGN KEY ([campaignId]) REFERENCES [dbo].[SmsCampaign]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE [dbo].[SmsCampaignRecipient] ADD CONSTRAINT [SmsCampaignRecipient_borrowerId_fkey] FOREIGN KEY ([borrowerId]) REFERENCES [dbo].[Borrower]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
