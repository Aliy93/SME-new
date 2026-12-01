-- Staff sign in with their mobile phone number.
--
-- Every account in use that has an Ethiopian mobile number (09… or 07…, written
-- any way: +251 911 22 33 44, 251911223344, 0911223344, 911223344) now signs in
-- with it: its sign-in name (username) becomes the number as people dial it,
-- 0911223344, and the phone column is stored the same way.
--
-- An account is left as it is, and keeps signing in with its old username
-- until an administrator gives it a number (Users → Edit, or
-- `npm run cli -- users:phone <username> <phone>`), when:
--   - it has no phone number, or one that is not a mobile number;
--   - another account in use has the same number (only one may sign in with it);
--   - the number is already another account's sign-in name (a deleted one too);
--   - it is deleted, or signs in through single sign-on.
--
-- Data only: no column changes.

BEGIN TRY

BEGIN TRAN;

WITH [digits] AS (
    SELECT [id],
           REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(LTRIM(RTRIM([phone_number])), ' ', ''), '-', ''), '(', ''), ')', ''), '+', '') AS [value]
    FROM [dbo].[users]
    WHERE [deleted_at] IS NULL
      AND [external_provider] IS NULL
      AND [phone_number] IS NOT NULL
),
[dialled] AS (
    SELECT [id],
           CASE
               WHEN LEN([value]) = 12 AND LEFT([value], 3) = '251' THEN '0' + RIGHT([value], 9)
               WHEN LEN([value]) = 10 AND LEFT([value], 1) = '0' THEN [value]
               WHEN LEN([value]) = 9 THEN '0' + [value]
           END AS [phone]
    FROM [digits]
),
[mobile] AS (
    SELECT [id], [phone]
    FROM [dialled]
    WHERE [phone] LIKE '0[79][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
)
UPDATE [u]
SET [u].[username] = [m].[phone],
    [u].[phone_number] = [m].[phone],
    [u].[version] = [u].[version] + 1,
    [u].[updated_at] = SYSUTCDATETIME(),
    [u].[updated_by] = N'system:migration'
FROM [dbo].[users] AS [u]
JOIN [mobile] AS [m] ON [m].[id] = [u].[id]
WHERE ([u].[username] <> [m].[phone] OR [u].[phone_number] <> [m].[phone])
  AND (SELECT COUNT(*) FROM [mobile] AS [same] WHERE [same].[phone] = [m].[phone]) = 1
  AND NOT EXISTS (
      SELECT 1 FROM [dbo].[users] AS [other]
      WHERE [other].[username] = [m].[phone] AND [other].[id] <> [u].[id]
  );

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
