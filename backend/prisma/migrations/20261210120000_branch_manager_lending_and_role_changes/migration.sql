-- Two standard roles get more (asked for on 10 December 2026):
--
--   Branch Manager  the lending permissions of a Loan Officer, next to the
--                   users of the branch. Left alone where somebody has given
--                   the role lending permissions already.
--   Administrator   users:assign-roles: change the roles of any account but a
--                   Super Admin's.
--
-- permissions:sync never changes a role that exists, so this does it once for
-- installations that have the roles. A new one gets them from permissions:sync
-- or the seed, and nothing happens here.
--
-- Data only: no column changes.

BEGIN TRY

BEGIN TRAN;

DECLARE @grants TABLE ([role_code] NVARCHAR(64) NOT NULL, [permission_code] NVARCHAR(128) NOT NULL);

INSERT INTO @grants ([role_code], [permission_code])
SELECT N'ADMIN', N'users:assign-roles'
FROM [dbo].[roles] AS [r]
WHERE [r].[code] = N'ADMIN' AND [r].[is_system] = 1 AND [r].[deleted_at] IS NULL
  AND EXISTS (
      SELECT 1 FROM [dbo].[role_permissions] AS [rp]
      JOIN [dbo].[permissions] AS [p] ON [p].[id] = [rp].[permission_id]
      WHERE [rp].[role_id] = [r].[id] AND [p].[code] = N'users:update'
  );

INSERT INTO @grants ([role_code], [permission_code])
SELECT N'BRANCH_MANAGER', [v].[code]
FROM [dbo].[roles] AS [r]
CROSS JOIN (VALUES
    (N'lending.dashboard:read'),
    (N'lending.applications:read'),
    (N'lending.applications:update'),
    (N'lending.applications:approve'),
    (N'lending.loans:read'),
    (N'lending.disbursements:read'),
    (N'lending.repayments:read'),
    (N'lending.repayments:create'),
    (N'lending.borrowers:read'),
    (N'lending.documents:read'),
    (N'lending.documents:approve'),
    (N'lending.notifications:read'),
    (N'lending.notifications.logs:read'),
    (N'lending.products:read'),
    (N'lending.reports:read'),
    (N'lending.approvals:read'),
    (N'approvals:read')
) AS [v] ([code])
WHERE [r].[code] = N'BRANCH_MANAGER' AND [r].[is_system] = 1 AND [r].[deleted_at] IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM [dbo].[role_permissions] AS [rp]
      JOIN [dbo].[permissions] AS [p] ON [p].[id] = [rp].[permission_id]
      WHERE [rp].[role_id] = [r].[id] AND [p].[code] LIKE N'lending.%'
  );

-- permissions:sync runs after the migrations: the new permission is added here.
INSERT INTO [dbo].[permissions] ([id], [created_at], [updated_at], [created_by], [updated_by], [code], [description])
SELECT LOWER(CONVERT(VARCHAR(36), NEWID())), SYSUTCDATETIME(), SYSUTCDATETIME(), N'system:migration', N'system:migration',
       N'users:assign-roles', N'Give any user any role except Super Administrator'
WHERE EXISTS (SELECT 1 FROM @grants WHERE [permission_code] = N'users:assign-roles')
  AND NOT EXISTS (SELECT 1 FROM [dbo].[permissions] WHERE [code] = N'users:assign-roles');

INSERT INTO [dbo].[role_permissions] ([role_id], [permission_id])
SELECT [r].[id], [p].[id]
FROM @grants AS [g]
JOIN [dbo].[roles] AS [r] ON [r].[code] = [g].[role_code]
JOIN [dbo].[permissions] AS [p] ON [p].[code] = [g].[permission_code] AND [p].[deleted_at] IS NULL
WHERE NOT EXISTS (
    SELECT 1 FROM [dbo].[role_permissions] AS [rp]
    WHERE [rp].[role_id] = [r].[id] AND [rp].[permission_id] = [p].[id]
);

UPDATE [dbo].[roles]
SET [version] = [version] + 1,
    [updated_at] = SYSUTCDATETIME(),
    [updated_by] = N'system:migration'
WHERE [code] IN (SELECT [role_code] FROM @grants);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
