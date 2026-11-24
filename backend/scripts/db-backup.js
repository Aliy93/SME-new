// One copy-only backup of the application database, before a deploy migrates it.
//
//   node scripts/db-backup.js
//
// SQL Server writes the backup itself, to a path on the database server:
// DB_BACKUP_DIR (default: the server's own backup directory). The login in
// DATABASE_URL needs db_backupoperator on the database.
//
// COPY_ONLY keeps it out of the DBA's backup chain (differential and log
// backups still follow the last full backup they scheduled), and CHECKSUM has
// the server verify every page as it writes. Retention of these files is the
// server's maintenance plan's job: nothing here deletes anything.
//
// A database that does not exist yet (a first deploy) is skipped. Any other
// failure exits non-zero, which stops the deploy before a migration runs.
import 'dotenv/config';
import sql from 'mssql';
import { toMssqlConfig } from './sqlserver-url.mjs';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

const target = toMssqlConfig(url);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
const name = `${target.database}-${stamp}.bak`;

let pool;
try {
  pool = await new sql.ConnectionPool(toMssqlConfig(url, { connectionTimeout: 15_000 })).connect();
} catch (error) {
  // ELOGIN on a missing database: the login's default database does not exist yet.
  if (error?.code === 'ELOGIN' && /cannot open database/i.test(error.message)) {
    console.log(`Database "${target.database}" does not exist yet, nothing to back up.`);
    process.exit(0);
  }
  console.error(`ERROR: could not connect to back up: ${error.message}`);
  process.exit(1);
}

try {
  const dirSetting = process.env.DB_BACKUP_DIR?.trim();
  const dir =
    dirSetting ||
    (
      await pool
        .request()
        .query(
          "SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)) AS dir",
        )
    ).recordset[0]?.dir;
  if (!dir) throw new Error('No backup directory: set DB_BACKUP_DIR to a path on the database server.');
  const separator = dir.includes('\\') ? '\\' : '/';
  const file = `${dir.replace(/[\\/]+$/, '')}${separator}${name}`;
  const database = `[${target.database.replaceAll(']', ']]')}]`;

  await pool
    .request()
    .input('file', sql.NVarChar, file)
    .query(`BACKUP DATABASE ${database} TO DISK = @file WITH COPY_ONLY, CHECKSUM, INIT, STATS = 25`);
  await pool
    .request()
    .input('file', sql.NVarChar, file)
    .query('RESTORE VERIFYONLY FROM DISK = @file WITH CHECKSUM');
  console.log(`Backup written and verified on the database server: ${file}`);
} catch (error) {
  console.error(`ERROR: the backup failed, nothing was migrated: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.close();
}
