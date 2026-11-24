// Prepares the SQL Server database, then applies pending Prisma migrations.
// Safe to run on every deploy: each step is a no-op once it is done.
//
//   node scripts/db-setup.js                 # ambient env (containers)
//   node scripts/db-setup.js .env            # npm run db:setup
//   node scripts/db-setup.js .env.staging    # npm run db:setup:staging
//
// Three situations, one command:
//   • the database does not exist      → it is created, then every migration runs
//   • an EXISTING SME Lending database → its tables are what the first migration
//     (the SME baseline) would create, so that migration is recorded as applied
//     and only the later ones run. No lending table or row is touched.
//   • already migrated                 → pending migrations only
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sql from 'mssql';
import { toMssqlConfig } from './sqlserver-url.mjs';

const BASELINE = '20260101000000_sme_lending_baseline';
const backendRoot = fileURLToPath(new URL('..', import.meta.url));

const envFile = process.argv[2];
if (envFile) {
  // Loaded before prisma.config.ts runs. Neither loadEnvFile nor dotenv
  // overrides a variable that is already set, so this file wins over .env.
  process.loadEnvFile(path.resolve(backendRoot, envFile));
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}

let existingSmeDatabase = false;
try {
  await ensureDatabase(databaseUrl);
  existingSmeDatabase = await isUnbaselinedSmeDatabase(databaseUrl);
} catch (error) {
  console.error(`Could not prepare the database: ${error.message}`);
  process.exit(1);
}

if (existingSmeDatabase) {
  console.log('Existing SME Lending database found: recording the baseline migration as applied.');
  const status = prisma(['migrate', 'resolve', '--applied', BASELINE]);
  if (status !== 0) process.exit(status);
}
process.exit(prisma(['migrate', 'deploy']));

async function ensureDatabase(url) {
  const target = toMssqlConfig(url);
  // CREATE DATABASE cannot run inside the database being created: use master.
  // A server that has just started (CI, a fresh container) opens its port
  // before it accepts logins: retry while it is still coming up.
  let pool;
  for (let attempt = 1; ; attempt += 1) {
    try {
      pool = await new sql.ConnectionPool(
        toMssqlConfig(url, { database: 'master', connectionTimeout: 10_000 }),
      ).connect();
      break;
    } catch (error) {
      // A login confined to its own database cannot open master. That is fine
      // when the database exists (the migration step will tell if it does not).
      if (error?.code === 'ELOGIN' || attempt >= 15) return;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
  try {
    const found = await pool
      .request()
      .input('name', sql.NVarChar, target.database)
      .query('SELECT 1 AS present FROM sys.databases WHERE name = @name');
    if (found.recordset.length > 0) {
      console.log(`Database "${target.database}" already exists on ${target.server}.`);
      return;
    }
    const quoted = `[${target.database.replaceAll(']', ']]')}]`;
    await pool.request().query(`CREATE DATABASE ${quoted}`);
    console.log(`Created database "${target.database}" on ${target.server}.`);
  } finally {
    await pool.close();
  }
}

/** Lending tables are there, but Prisma has no record of the baseline migration. */
async function isUnbaselinedSmeDatabase(url) {
  const pool = await new sql.ConnectionPool(
    toMssqlConfig(url, { connectionTimeout: 10_000 }),
  ).connect();
  try {
    const tables = await pool.request().query(
      "SELECT OBJECT_ID(N'dbo.Loan', N'U') AS loan, OBJECT_ID(N'dbo.LoanProvider', N'U') AS provider, OBJECT_ID(N'dbo._prisma_migrations', N'U') AS migrations",
    );
    const { loan, provider, migrations } = tables.recordset[0];
    if (!loan || !provider) return false;
    if (!migrations) return true;
    const recorded = await pool
      .request()
      .input('name', sql.NVarChar, BASELINE)
      .query('SELECT 1 AS present FROM dbo._prisma_migrations WHERE migration_name = @name');
    return recorded.recordset.length === 0;
  } finally {
    await pool.close();
  }
}

function prisma(args) {
  // Run the CLI with the current Node binary: no npx and no shell, so it
  // behaves the same on Windows and in the Alpine image.
  const require = createRequire(import.meta.url);
  const manifest = require.resolve('prisma/package.json');
  const prismaPackage = require('prisma/package.json');
  const cli = path.join(path.dirname(manifest), prismaPackage.bin.prisma);
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: backendRoot, stdio: 'inherit' });
  return result.status ?? 1;
}
