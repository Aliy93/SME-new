/**
 * The stress test's environment: a throwaway database (never the one in
 * backend/.env), prepared the way the API tests prepare theirs, and the
 * compiled backend started against it with every outside service replaced.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

export const backendRoot = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(path.join(backendRoot, 'package.json'));
export const sql = require('mssql');
export const { toMssqlConfig } = await import(
  pathToFileURL(path.join(backendRoot, 'scripts', 'sqlserver-url.mjs')).href
);

/** Something is not set up to run safely: nothing was started. Exit code 2. */
export class Refusal extends Error {}

/** The API tests' rule: only a database whose name says it is disposable. */
const THROWAWAY = /_(test|ci|e2e)$/i;

/**
 * How long the BFF waits for the backend before it answers the user 504
 * (BACKEND_TIMEOUT_MS in frontend/.env.local or .env; 15 s by default).
 * Only that setting is read.
 */
export function bffTimeoutMs() {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(backendRoot, '..', 'frontend', name);
    if (!existsSync(file)) continue;
    const value = Number(parseEnv(readFileSync(file, 'utf8')).BACKEND_TIMEOUT_MS);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return 15_000;
}

export function readDotEnv() {
  const file = path.join(backendRoot, '.env');
  if (!existsSync(file))
    throw new Refusal('backend/.env is missing (copy .env.example and fill it in).');
  return parseEnv(readFileSync(file, 'utf8'));
}

/**
 * The database to stress: STRESS_DATABASE_URL, or backend/.env's server and
 * login with another database name. Refused unless the name ends in _test,
 * _ci or _e2e: the run writes thousands of rows to an append-only audit trail.
 */
export function stressDatabase(dotenv, name) {
  const explicit = process.env.STRESS_DATABASE_URL;
  const base = explicit ?? process.env.DATABASE_URL ?? dotenv.DATABASE_URL;
  if (!base) throw new Refusal('No DATABASE_URL in backend/.env and no STRESS_DATABASE_URL.');
  const url = explicit ?? base.replace(/(;database=)(\{(?:[^}]|\}\})*\}|[^;]*)/i, `$1${name}`);
  const database = toMssqlConfig(url).database ?? '';
  if (!THROWAWAY.test(database)) {
    throw new Refusal(
      `Refusing to stress database "${database}". Use a throwaway database whose name ends in _test, _ci or _e2e ` +
        '(--database, or STRESS_DATABASE_URL).',
    );
  }
  return { url, database, server: toMssqlConfig(url).server };
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Newest modification time under a directory, for files matching the filter. */
function newest(dir, matches) {
  let latest = 0;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, item.name);
    if (item.isDirectory()) latest = Math.max(latest, newest(file, matches));
    else if (matches(item.name)) latest = Math.max(latest, statSync(file).mtimeMs);
  }
  return latest;
}

/** Builds dist/ when a source file is newer than the build (as scripts/cli.mjs does). */
export function ensureBuilt(say) {
  const entry = path.join(backendRoot, 'dist', 'main.js');
  const stale =
    !existsSync(entry) ||
    newest(path.join(backendRoot, 'src'), (n) => n.endsWith('.ts') && !n.endsWith('.spec.ts')) >
      newest(path.join(backendRoot, 'dist'), (n) => n.endsWith('.js'));
  if (!stale) return false;
  say('Building the backend (sources changed)…');
  const nest = require.resolve('@nestjs/cli/bin/nest.js');
  const build = spawnSync(process.execPath, [nest, 'build'], {
    cwd: backendRoot,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (build.status !== 0) throw new Refusal('The backend build failed.');
  return true;
}

const quoteName = (name) => `[${name.replace(/]/g, ']]')}]`;

/** Runs a backend script to completion; its output goes to the run's log. */
function runScript(label, args, env, log) {
  log.write(`\n── ${label} ──\n`);
  const result = spawnSync(process.execPath, args, { cwd: backendRoot, env, encoding: 'utf8' });
  log.write(result.stdout ?? '');
  log.write(result.stderr ?? '');
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`
      .trim()
      .split('\n')
      .slice(-15)
      .join('\n');
    throw new Error(`${label} failed (exit ${result.status}):\n${tail}`);
  }
}

async function onMaster(url, work) {
  const pool = await new sql.ConnectionPool(
    toMssqlConfig(url, { database: 'master', connectionTimeout: 15_000 }),
  ).connect();
  try {
    return await work(pool);
  } finally {
    await pool.close();
  }
}

/**
 * Creates (or with `fresh`, recreates) the stress database, applies every
 * migration with the deploy script, loads the development seed with this
 * run's password, and sets READ_COMMITTED_SNAPSHOT when asked.
 */
export async function prepareDatabase({ url, database, fresh, rcsi, env, seedPassword, log }) {
  if (!THROWAWAY.test(database)) throw new Refusal(`Not a throwaway database: ${database}`);
  if (fresh) {
    await onMaster(url, async (master) => {
      const found = await master
        .request()
        .input('name', sql.NVarChar, database)
        .query('SELECT 1 AS present FROM sys.databases WHERE name = @name');
      if (found.recordset.length === 0) return;
      const q = quoteName(database);
      await master
        .request()
        .batch(`ALTER DATABASE ${q} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${q};`);
    });
  }
  const dbEnv = { ...env, DATABASE_URL: url };
  runScript('db-setup', [path.join('scripts', 'db-setup.js')], dbEnv, log);
  runScript(
    'seed',
    [
      path.join('node_modules', 'tsx', 'dist', 'cli.mjs'),
      '--conditions=development',
      path.join('prisma', 'seed.ts'),
    ],
    { ...dbEnv, SEED_PASSWORD: seedPassword },
    log,
  );
  return onMaster(url, async (master) => {
    if (rcsi) {
      await master
        .request()
        .batch(
          `ALTER DATABASE ${quoteName(database)} SET READ_COMMITTED_SNAPSHOT ${rcsi === 'on' ? 'ON' : 'OFF'} WITH ROLLBACK IMMEDIATE;`,
        );
    }
    // SQL Server Express creates databases with AUTO_CLOSE on: closed (and its
    // plan cache dropped) whenever the last connection goes. A server in
    // production keeps it off.
    await master.request().batch(`ALTER DATABASE ${quoteName(database)} SET AUTO_CLOSE OFF;`);
    // Query Store keeps every statement's timings in the database itself (the
    // plan cache is trimmed under memory pressure): emptied here, so it holds
    // this run only.
    try {
      await master
        .request()
        .batch(
          `ALTER DATABASE ${quoteName(database)} SET QUERY_STORE = ON (OPERATION_MODE = READ_WRITE, QUERY_CAPTURE_MODE = ALL);` +
            `ALTER DATABASE ${quoteName(database)} SET QUERY_STORE CLEAR;`,
        );
    } catch {
      // Before SQL Server 2016: the report goes without the statement list.
    }
    const row = await master
      .request()
      .input('name', sql.NVarChar, database)
      .query(
        `SELECT is_read_committed_snapshot_on AS rcsi, CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edition,
                CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64)) AS version,
                (SELECT cpu_count FROM sys.dm_os_sys_info) AS cpus
         FROM sys.databases WHERE name = @name`,
      );
    const r = row.recordset[0];
    return { rcsi: Boolean(r.rcsi), edition: r.edition, version: r.version, cpus: r.cpus };
  });
}

/**
 * Starts dist/main.js on the given port and waits for /health/ready. Its log
 * (JSON lines) goes to the run's log file and is scanned for errors and for
 * transactions SQL Server picked as deadlock victims.
 */
export async function startBackend({ env, port, logPath }) {
  mkdirSync(path.dirname(logPath), { recursive: true });
  const file = createWriteStream(logPath, { flags: 'a' });
  const child = spawn(process.execPath, [path.join('dist', 'main.js')], {
    cwd: backendRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stats = {
    errors: 0,
    warnings: 0,
    deadlockRetries: 0,
    /** Audit records the database did not take in time, kept on disk and written to the trail later. */
    auditKeptOnDisk: 0,
    /** Requests the backend itself logged as slow. */
    slowRequests: 0,
    errorMessages: new Map(),
    warningMessages: new Map(),
    tail: [],
  };
  let pending = '';
  const scan = (chunk) => {
    file.write(chunk);
    pending += chunk.toString('utf8');
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      stats.tail.push(line);
      if (stats.tail.length > 40) stats.tail.shift();
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const message = String(entry.msg ?? entry.message ?? '').slice(0, 160);
      if (/Deadlock: the transaction starts over/.test(message)) stats.deadlockRetries += 1;
      if (/^Audit record kept on disk/.test(message)) stats.auditKeptOnDisk += 1;
      if (/^Slow request/.test(message)) stats.slowRequests += 1;
      if (entry.level >= 50) {
        stats.errors += 1;
        const detail = entry.err?.message
          ? `${message} — ${String(entry.err.message).slice(0, 160)}`
          : message;
        stats.errorMessages.set(detail, (stats.errorMessages.get(detail) ?? 0) + 1);
      } else if (entry.level >= 40) {
        stats.warnings += 1;
        stats.warningMessages.set(message, (stats.warningMessages.get(message) ?? 0) + 1);
      }
    }
  };
  child.stdout.on('data', scan);
  child.stderr.on('data', scan);
  let exitCode = null;
  const exited = new Promise((resolve) =>
    child.on('exit', (code) => {
      exitCode = code ?? -1;
      resolve(exitCode);
    }),
  );

  const url = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (;;) {
    if (exitCode !== null) {
      throw new Error(
        `The backend exited (code ${exitCode}) before it was ready:\n${stats.tail.slice(-15).join('\n')}`,
      );
    }
    try {
      const reply = await fetch(`${url}/health/ready`, { signal: AbortSignal.timeout(2_000) });
      if (reply.ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - started > 120_000) {
      child.kill();
      throw new Error(
        `The backend was not ready after two minutes:\n${stats.tail.slice(-15).join('\n')}`,
      );
    }
    await sleep(500);
  }

  let stopping = null;
  return {
    url,
    stats,
    readyMs: Date.now() - started,
    get running() {
      return exitCode === null;
    },
    /** Stops the process (once, however often it is called) and closes its log. */
    stop() {
      stopping ??= (async () => {
        if (exitCode === null) {
          child.kill();
          await Promise.race([exited, sleep(10_000)]);
        }
        await new Promise((resolve) => file.end(resolve));
      })();
      return stopping;
    },
  };
}
