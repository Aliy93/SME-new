BEGIN TRY

BEGIN TRAN;

-- DropForeignKey
ALTER TABLE [dbo].[PendingChange] DROP CONSTRAINT [PendingChange_createdById_fkey];

-- DropForeignKey
ALTER TABLE [dbo].[PendingChange] DROP CONSTRAINT [PendingChange_decidedById_fkey];

-- AlterTable
ALTER TABLE [dbo].[PendingChange] ADD [createdByName] NVARCHAR(160) NOT NULL CONSTRAINT [PendingChange_createdByName_df] DEFAULT '',
[decidedByName] NVARCHAR(160);

-- CreateTable
CREATE TABLE [dbo].[users] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [users_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [created_by] NVARCHAR(64),
    [updated_by] NVARCHAR(64),
    [version] INT NOT NULL CONSTRAINT [users_version_df] DEFAULT 1,
    [deleted_at] DATETIME2,
    [deleted_by] NVARCHAR(64),
    [username] NVARCHAR(64) NOT NULL,
    [email] NVARCHAR(254) NOT NULL,
    [full_name] NVARCHAR(160) NOT NULL,
    [phone_number] NVARCHAR(32),
    [password_hash] NVARCHAR(255),
    [status] NVARCHAR(32) NOT NULL CONSTRAINT [users_status_df] DEFAULT 'ACTIVE',
    [branch_code] NVARCHAR(16),
    [external_subject] NVARCHAR(255),
    [external_provider] NVARCHAR(64),
    [mfa_enabled] BIT NOT NULL CONSTRAINT [users_mfa_enabled_df] DEFAULT 0,
    [mfa_method] NVARCHAR(32),
    [mfa_secret] NVARCHAR(512),
    [failed_login_attempts] INT NOT NULL CONSTRAINT [users_failed_login_attempts_df] DEFAULT 0,
    [locked_until] DATETIME2,
    [last_login_at] DATETIME2,
    [password_changed_at] DATETIME2,
    [password_must_change] BIT NOT NULL CONSTRAINT [users_password_must_change_df] DEFAULT 0,
    CONSTRAINT [users_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [users_username_key] UNIQUE NONCLUSTERED ([username]),
    CONSTRAINT [users_email_key] UNIQUE NONCLUSTERED ([email])
);

-- CreateTable
CREATE TABLE [dbo].[roles] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [roles_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [created_by] NVARCHAR(64),
    [updated_by] NVARCHAR(64),
    [version] INT NOT NULL CONSTRAINT [roles_version_df] DEFAULT 1,
    [deleted_at] DATETIME2,
    [deleted_by] NVARCHAR(64),
    [code] NVARCHAR(64) NOT NULL,
    [name] NVARCHAR(120) NOT NULL,
    [description] NVARCHAR(500),
    [is_system] BIT NOT NULL CONSTRAINT [roles_is_system_df] DEFAULT 0,
    CONSTRAINT [roles_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [roles_code_key] UNIQUE NONCLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[permissions] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [permissions_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [created_by] NVARCHAR(64),
    [updated_by] NVARCHAR(64),
    [version] INT NOT NULL CONSTRAINT [permissions_version_df] DEFAULT 1,
    [deleted_at] DATETIME2,
    [deleted_by] NVARCHAR(64),
    [code] NVARCHAR(128) NOT NULL,
    [description] NVARCHAR(500),
    CONSTRAINT [permissions_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [permissions_code_key] UNIQUE NONCLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[user_roles] (
    [user_id] VARCHAR(36) NOT NULL,
    [role_id] VARCHAR(36) NOT NULL,
    [assigned_at] DATETIME2 NOT NULL CONSTRAINT [user_roles_assigned_at_df] DEFAULT CURRENT_TIMESTAMP,
    [assigned_by] NVARCHAR(64),
    CONSTRAINT [user_roles_pkey] PRIMARY KEY CLUSTERED ([user_id],[role_id])
);

-- CreateTable
CREATE TABLE [dbo].[role_permissions] (
    [role_id] VARCHAR(36) NOT NULL,
    [permission_id] VARCHAR(36) NOT NULL,
    CONSTRAINT [role_permissions_pkey] PRIMARY KEY CLUSTERED ([role_id],[permission_id])
);

-- CreateTable
CREATE TABLE [dbo].[audit_logs] (
    [id] VARCHAR(36) NOT NULL,
    [seq] BIGINT NOT NULL,
    [prev_hash] CHAR(64),
    [hash] CHAR(64),
    [occurred_at] DATETIME2 NOT NULL CONSTRAINT [audit_logs_occurred_at_df] DEFAULT CURRENT_TIMESTAMP,
    [actor_id] NVARCHAR(64),
    [actor_username] NVARCHAR(64),
    [action] NVARCHAR(96) NOT NULL,
    [category] NVARCHAR(32) NOT NULL,
    [resource_type] NVARCHAR(64),
    [resource_id] NVARCHAR(128),
    [outcome] NVARCHAR(32) NOT NULL,
    [error_code] NVARCHAR(64),
    [ip_address] NVARCHAR(64),
    [user_agent] NVARCHAR(512),
    [correlation_id] NVARCHAR(64),
    [metadata] NVARCHAR(max),
    CONSTRAINT [audit_logs_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [audit_logs_seq_key] UNIQUE NONCLUSTERED ([seq])
);

-- CreateTable
CREATE TABLE [dbo].[audit_checkpoints] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [audit_checkpoints_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [kind] NVARCHAR(32) NOT NULL,
    [seq] BIGINT NOT NULL,
    [hash] CHAR(64) NOT NULL,
    [from_seq] BIGINT,
    [record_count] INT NOT NULL,
    [archive_ref] NVARCHAR(512),
    [created_by] NVARCHAR(64),
    CONSTRAINT [audit_checkpoints_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[retention_runs] (
    [id] VARCHAR(36) NOT NULL,
    [started_at] DATETIME2 NOT NULL CONSTRAINT [retention_runs_started_at_df] DEFAULT CURRENT_TIMESTAMP,
    [finished_at] DATETIME2,
    [trigger] NVARCHAR(16) NOT NULL,
    [dry_run] BIT NOT NULL,
    [status] NVARCHAR(32) NOT NULL CONSTRAINT [retention_runs_status_df] DEFAULT 'RUNNING',
    [triggered_by] NVARCHAR(64),
    [results] NVARCHAR(max),
    [error] NVARCHAR(1000),
    CONSTRAINT [retention_runs_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[password_history] (
    [id] VARCHAR(36) NOT NULL,
    [user_id] VARCHAR(36) NOT NULL,
    [password_hash] NVARCHAR(255) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [password_history_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [password_history_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[approval_requests] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [approval_requests_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [version] INT NOT NULL CONSTRAINT [approval_requests_version_df] DEFAULT 1,
    [action] NVARCHAR(96) NOT NULL,
    [resource_type] NVARCHAR(64) NOT NULL,
    [resource_id] NVARCHAR(128),
    [summary] NVARCHAR(300) NOT NULL,
    [payload] NVARCHAR(max) NOT NULL,
    [before] NVARCHAR(max),
    [after] NVARCHAR(max),
    [status] NVARCHAR(32) NOT NULL CONSTRAINT [approval_requests_status_df] DEFAULT 'PENDING',
    [maker_id] NVARCHAR(64) NOT NULL,
    [maker_name] NVARCHAR(160) NOT NULL,
    [maker_comment] NVARCHAR(1000),
    [checker_id] NVARCHAR(64),
    [checker_name] NVARCHAR(160),
    [checker_comment] NVARCHAR(1000),
    [checker_permissions] NVARCHAR(max) NOT NULL CONSTRAINT [approval_requests_checker_permissions_df] DEFAULT '[]',
    [decided_at] DATETIME2,
    [expires_at] DATETIME2 NOT NULL,
    [result] NVARCHAR(max),
    [error_code] NVARCHAR(64),
    [correlation_id] NVARCHAR(64),
    CONSTRAINT [approval_requests_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[notifications] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [notifications_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [recipient_id] VARCHAR(36) NOT NULL,
    [category] NVARCHAR(32) NOT NULL,
    [severity] NVARCHAR(32) NOT NULL CONSTRAINT [notifications_severity_df] DEFAULT 'INFO',
    [template] NVARCHAR(96) NOT NULL,
    [params] NVARCHAR(max),
    [title] NVARCHAR(200) NOT NULL,
    [body] NVARCHAR(2000) NOT NULL,
    [link] NVARCHAR(512),
    [sender_name] NVARCHAR(160),
    [thread_key] NVARCHAR(128),
    [read_at] DATETIME2,
    [starred_at] DATETIME2,
    [archived_at] DATETIME2,
    [deleted_at] DATETIME2,
    CONSTRAINT [notifications_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[notification_preferences] (
    [user_id] VARCHAR(36) NOT NULL,
    [category] NVARCHAR(32) NOT NULL,
    [in_app] BIT NOT NULL CONSTRAINT [notification_preferences_in_app_df] DEFAULT 1,
    [email] BIT NOT NULL CONSTRAINT [notification_preferences_email_df] DEFAULT 0,
    [updated_at] DATETIME2 NOT NULL,
    CONSTRAINT [notification_preferences_pkey] PRIMARY KEY CLUSTERED ([user_id],[category])
);

-- CreateTable
CREATE TABLE [dbo].[reference_data_types] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [reference_data_types_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [created_by] NVARCHAR(64),
    [updated_by] NVARCHAR(64),
    [version] INT NOT NULL CONSTRAINT [reference_data_types_version_df] DEFAULT 1,
    [deleted_at] DATETIME2,
    [deleted_by] NVARCHAR(64),
    [code] NVARCHAR(64) NOT NULL,
    [name] NVARCHAR(120) NOT NULL,
    [description] NVARCHAR(500),
    [is_system] BIT NOT NULL CONSTRAINT [reference_data_types_is_system_df] DEFAULT 0,
    [attributes] NVARCHAR(max) NOT NULL CONSTRAINT [reference_data_types_attributes_df] DEFAULT '[]',
    [parent_type_code] NVARCHAR(64),
    CONSTRAINT [reference_data_types_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [reference_data_types_code_key] UNIQUE NONCLUSTERED ([code])
);

-- CreateTable
CREATE TABLE [dbo].[reference_data_items] (
    [id] VARCHAR(36) NOT NULL,
    [created_at] DATETIME2 NOT NULL CONSTRAINT [reference_data_items_created_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updated_at] DATETIME2 NOT NULL,
    [created_by] NVARCHAR(64),
    [updated_by] NVARCHAR(64),
    [version] INT NOT NULL CONSTRAINT [reference_data_items_version_df] DEFAULT 1,
    [deleted_at] DATETIME2,
    [deleted_by] NVARCHAR(64),
    [type_id] VARCHAR(36) NOT NULL,
    [code] NVARCHAR(64) NOT NULL,
    [label] NVARCHAR(160) NOT NULL,
    [labels] NVARCHAR(max) NOT NULL CONSTRAINT [reference_data_items_labels_df] DEFAULT '{}',
    [description] NVARCHAR(500),
    [sort_order] INT NOT NULL CONSTRAINT [reference_data_items_sort_order_df] DEFAULT 0,
    [active] BIT NOT NULL CONSTRAINT [reference_data_items_active_df] DEFAULT 1,
    [valid_from] DATETIME2,
    [valid_to] DATETIME2,
    [parent_code] NVARCHAR(64),
    [attributes] NVARCHAR(max) NOT NULL CONSTRAINT [reference_data_items_attributes_df] DEFAULT '{}',
    CONSTRAINT [reference_data_items_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [reference_data_items_type_id_code_key] UNIQUE NONCLUSTERED ([type_id],[code])
);

-- CreateTable
CREATE TABLE [dbo].[settings] (
    [key] NVARCHAR(100) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updated_at] DATETIME2 NOT NULL,
    [updated_by] NVARCHAR(64),
    CONSTRAINT [settings_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[LendingStaffScope] (
    [userId] VARCHAR(64) NOT NULL,
    [providerId] NVARCHAR(1000) NOT NULL,
    [updatedById] VARCHAR(64),
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [LendingStaffScope_pkey] PRIMARY KEY CLUSTERED ([userId])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [users_external_provider_external_subject_idx] ON [dbo].[users]([external_provider], [external_subject]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [users_status_idx] ON [dbo].[users]([status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [users_branch_code_idx] ON [dbo].[users]([branch_code]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [users_deleted_at_idx] ON [dbo].[users]([deleted_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [user_roles_role_id_idx] ON [dbo].[user_roles]([role_id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [role_permissions_permission_id_idx] ON [dbo].[role_permissions]([permission_id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_logs_occurred_at_idx] ON [dbo].[audit_logs]([occurred_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_logs_actor_id_occurred_at_idx] ON [dbo].[audit_logs]([actor_id], [occurred_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_logs_resource_type_resource_id_idx] ON [dbo].[audit_logs]([resource_type], [resource_id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_logs_action_occurred_at_idx] ON [dbo].[audit_logs]([action], [occurred_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_logs_correlation_id_idx] ON [dbo].[audit_logs]([correlation_id]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [audit_checkpoints_kind_seq_idx] ON [dbo].[audit_checkpoints]([kind], [seq]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [retention_runs_started_at_idx] ON [dbo].[retention_runs]([started_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [password_history_user_id_created_at_idx] ON [dbo].[password_history]([user_id], [created_at] DESC);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_requests_status_created_at_idx] ON [dbo].[approval_requests]([status], [created_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_requests_maker_id_created_at_idx] ON [dbo].[approval_requests]([maker_id], [created_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_requests_resource_type_resource_id_status_idx] ON [dbo].[approval_requests]([resource_type], [resource_id], [status]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [approval_requests_expires_at_idx] ON [dbo].[approval_requests]([expires_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [notifications_recipient_id_deleted_at_archived_at_created_at_idx] ON [dbo].[notifications]([recipient_id], [deleted_at], [archived_at], [created_at] DESC);

-- CreateIndex
CREATE NONCLUSTERED INDEX [notifications_recipient_id_read_at_idx] ON [dbo].[notifications]([recipient_id], [read_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [notifications_created_at_idx] ON [dbo].[notifications]([created_at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [reference_data_items_type_id_active_sort_order_idx] ON [dbo].[reference_data_items]([type_id], [active], [sort_order]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [LendingStaffScope_providerId_idx] ON [dbo].[LendingStaffScope]([providerId]);

-- AddForeignKey
ALTER TABLE [dbo].[user_roles] ADD CONSTRAINT [user_roles_user_id_fkey] FOREIGN KEY ([user_id]) REFERENCES [dbo].[users]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[user_roles] ADD CONSTRAINT [user_roles_role_id_fkey] FOREIGN KEY ([role_id]) REFERENCES [dbo].[roles]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[role_permissions] ADD CONSTRAINT [role_permissions_role_id_fkey] FOREIGN KEY ([role_id]) REFERENCES [dbo].[roles]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[role_permissions] ADD CONSTRAINT [role_permissions_permission_id_fkey] FOREIGN KEY ([permission_id]) REFERENCES [dbo].[permissions]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[password_history] ADD CONSTRAINT [password_history_user_id_fkey] FOREIGN KEY ([user_id]) REFERENCES [dbo].[users]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[notifications] ADD CONSTRAINT [notifications_recipient_id_fkey] FOREIGN KEY ([recipient_id]) REFERENCES [dbo].[users]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[notification_preferences] ADD CONSTRAINT [notification_preferences_user_id_fkey] FOREIGN KEY ([user_id]) REFERENCES [dbo].[users]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[reference_data_items] ADD CONSTRAINT [reference_data_items_type_id_fkey] FOREIGN KEY ([type_id]) REFERENCES [dbo].[reference_data_types]([id]) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE [dbo].[LendingStaffScope] ADD CONSTRAINT [LendingStaffScope_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[LoanProvider]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Change requests carry the maker's and checker's names themselves (staff are
-- AppCore users now). Names of requests made before the move come from SME's
-- own User table.
EXEC(N'UPDATE c SET c.createdByName = u.fullName FROM dbo.PendingChange c JOIN dbo.[User] u ON u.id = c.createdById WHERE c.createdByName = N''''');
EXEC(N'UPDATE c SET c.decidedByName = u.fullName FROM dbo.PendingChange c JOIN dbo.[User] u ON u.id = c.decidedById WHERE c.decidedByName IS NULL');

-- One external identity per user; users without one are not compared
-- (SQL Server treats NULLs as equal inside a plain UNIQUE index).
CREATE UNIQUE NONCLUSTERED INDEX [users_external_provider_external_subject_key]
  ON [dbo].[users]([external_provider], [external_subject])
  WHERE [external_provider] IS NOT NULL AND [external_subject] IS NOT NULL;

-- Chain positions of the audit trail.
CREATE SEQUENCE [dbo].[audit_logs_seq] AS BIGINT START WITH 1 INCREMENT BY 1 NO CACHE;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tamper resistance for the audit trail (defence in depth next to the hash chain)
--   • UPDATE is allowed only to SEAL a row once (hash from NULL to a value)
--     without touching any other column.
--   • DELETE is allowed only inside a retention purge, which holds the
--     transaction-owned application lock "appcore:audit-purge" (released by
--     SQL Server at commit or rollback, so it cannot leak to another request).
-- A database owner can still drop the trigger — the HMAC chain detects that.
-- TRUNCATE needs ALTER permission on the table: do not grant it to the
-- application login in production.
-- ─────────────────────────────────────────────────────────────────────────────
EXEC(N'
CREATE TRIGGER [dbo].[audit_logs_append_only] ON [dbo].[audit_logs]
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS (SELECT 1 FROM inserted)
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM deleted) RETURN;
    DECLARE @purge nvarchar(32) = N''NoLock'';
    -- APPLOCK_MODE raises outside a user transaction: that is a plain DELETE, not a purge.
    BEGIN TRY
      SET @purge = APPLOCK_MODE(''public'', ''appcore:audit-purge'', ''Transaction'');
    END TRY
    BEGIN CATCH
      SET @purge = N''NoLock'';
    END CATCH;
    IF @purge = N''Exclusive'' RETURN;
    THROW 51000, ''audit_logs is append-only (DELETE rejected)'', 1;
  END;

  IF EXISTS (SELECT 1 FROM deleted WHERE [hash] IS NOT NULL)
     OR EXISTS (SELECT 1 FROM inserted WHERE [hash] IS NULL)
     OR EXISTS (
       SELECT [id], [seq], [occurred_at], [actor_id], [actor_username], [action], [category],
              [resource_type], [resource_id], [outcome], [error_code], [ip_address],
              [user_agent], [correlation_id], [metadata]
       FROM deleted
       EXCEPT
       SELECT [id], [seq], [occurred_at], [actor_id], [actor_username], [action], [category],
              [resource_type], [resource_id], [outcome], [error_code], [ip_address],
              [user_agent], [correlation_id], [metadata]
       FROM inserted)
    THROW 51000, ''audit_logs is append-only (UPDATE rejected)'', 1;
END');

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

