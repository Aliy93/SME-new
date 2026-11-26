/**
 * What must still hold after the load, read straight from the database where
 * the API itself is under test, and SQL Server's own lock counters.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { backendRoot, sql, toMssqlConfig } from './harness.mjs';

export async function openDatabase(url) {
  return new sql.ConnectionPool({ ...toMssqlConfig(url), pool: { max: 2, min: 0 } }).connect();
}

const cents = (decimal) => Math.round(Number(decimal ?? 0) * 100);

/**
 * Server-wide lock counters and waits (cumulative since SQL Server started,
 * so a difference between two snapshots is what happened in between). Needs
 * VIEW SERVER STATE; null without it.
 */
export async function serverCounters(db) {
  try {
    const counters = await db.request().query(`
      SELECT RTRIM(counter_name) AS name, cntr_value AS value
      FROM sys.dm_os_performance_counters
      WHERE object_name LIKE '%:Locks%' AND instance_name = '_Total'
        AND counter_name IN ('Number of Deadlocks/sec', 'Lock Waits/sec', 'Lock Timeouts (timeout > 0)/sec', 'Lock Wait Time (ms)')`);
    const waits = await db.request().query(`
      SELECT wait_type AS type, waiting_tasks_count AS tasks, wait_time_ms AS ms
      FROM sys.dm_os_wait_stats
      WHERE wait_type LIKE 'LCK_M_%' OR wait_type IN ('WRITELOG', 'PAGEIOLATCH_SH', 'PAGEIOLATCH_EX', 'PAGELATCH_EX',
        'PAGELATCH_SH', 'ASYNC_NETWORK_IO', 'SOS_SCHEDULER_YIELD', 'THREADPOOL', 'RESOURCE_SEMAPHORE', 'CXPACKET')`);
    const value = (name) => Number(counters.recordset.find((r) => r.name === name)?.value ?? 0);
    return {
      deadlocks: value('Number of Deadlocks/sec'),
      lockWaits: value('Lock Waits/sec'),
      lockTimeouts: value('Lock Timeouts (timeout > 0)/sec'),
      lockWaitMs: value('Lock Wait Time (ms)'),
      waits: Object.fromEntries(
        waits.recordset.map((w) => [w.type, { tasks: Number(w.tasks), ms: Number(w.ms) }]),
      ),
    };
  } catch {
    return null;
  }
}

export function counterDelta(before, after) {
  if (!before || !after) return null;
  const waits = Object.entries(after.waits)
    .map(([type, w]) => ({
      type,
      tasks: w.tasks - (before.waits[type]?.tasks ?? 0),
      ms: w.ms - (before.waits[type]?.ms ?? 0),
    }))
    .filter((w) => w.ms > 0)
    .sort((a, b) => b.ms - a.ms);
  return {
    deadlocks: after.deadlocks - before.deadlocks,
    lockWaits: after.lockWaits - before.lockWaits,
    lockTimeouts: after.lockTimeouts - before.lockTimeouts,
    lockWaitMs: after.lockWaitMs - before.lockWaitMs,
    waits,
  };
}

/**
 * The statements the stress database spent the most time on during the run,
 * from its Query Store (emptied when the database was prepared). Elapsed time
 * includes waiting for locks, connections' turn and memory, so a statement
 * that mostly waits ranks high. Null when Query Store is not available.
 */
export async function topStatements(db, limit = 8) {
  try {
    const rows = await db.request().input('limit', sql.Int, limit).query(`
        SELECT TOP (@limit)
          SUM(rs.count_executions) AS executions,
          SUM(rs.avg_duration * rs.count_executions) / 1000 AS elapsedMs,
          SUM(rs.avg_cpu_time * rs.count_executions) / 1000 AS cpuMs,
          MAX(rs.max_duration) / 1000 AS maxMs,
          SUM(rs.avg_logical_io_reads * rs.count_executions) AS reads,
          MAX(rs.max_query_max_used_memory) * 8 AS maxGrantKb,
          MAX(qt.query_sql_text) AS statement
        FROM sys.query_store_runtime_stats rs
        JOIN sys.query_store_plan p ON p.plan_id = rs.plan_id
        JOIN sys.query_store_query q ON q.query_id = p.query_id
        JOIN sys.query_store_query_text qt ON qt.query_text_id = q.query_text_id
        GROUP BY q.query_id
        ORDER BY elapsedMs DESC`);
    return rows.recordset.map((r) => ({
      executions: Number(r.executions),
      elapsedMs: Number(r.elapsedMs),
      cpuMs: Number(r.cpuMs),
      maxMs: Number(r.maxMs),
      reads: Number(r.reads),
      maxGrantKb: Number(r.maxGrantKb ?? 0),
      // The driver's parameter list, "(@P1 nvarchar(25),…)", comes before the statement.
      statement: String(r.statement ?? '')
        .replace(/\s+/g, ' ')
        .replace(/^\((?:@\w+ [\w]+(?:\([^)]*\))?,?\s*)+\)/, '')
        .trim(),
    }));
  } catch {
    return null;
  }
}

/** Every wallet payment of the run's providers, with what was booked for it. */
export async function walletPayments(db, providerIds) {
  const request = db.request();
  const names = providerIds.map((id, i) => {
    request.input(`p${i}`, sql.VarChar(64), id);
    return `@p${i}`;
  });
  const rows = await request.query(`
    SELECT pi.transactionId, pi.loanId, pi.status, pi.failureCode, pi.amount,
           COUNT(r.id) AS booked, SUM(r.amount) AS bookedAmount,
           (SELECT COUNT(*) FROM dbo.JournalEntry j WHERE j.idempotencyKey = CONCAT('UNAPPLIED:', pi.transactionId)) AS heldAsCredit
    FROM dbo.PaymentIntent pi
    JOIN dbo.Loan l ON l.id = pi.loanId
    LEFT JOIN dbo.Repayment r ON r.paymentIntentId = pi.id AND r.status = 'POSTED'
    WHERE l.providerId IN (${names.join(', ')})
    GROUP BY pi.id, pi.transactionId, pi.loanId, pi.status, pi.failureCode, pi.amount`);
  return new Map(
    rows.recordset.map((r) => [
      r.transactionId,
      {
        loanId: r.loanId,
        status: r.status,
        failureCode: r.failureCode,
        amount: cents(r.amount),
        booked: Number(r.booked),
        bookedAmount: cents(r.bookedAmount),
        heldAsCredit: Number(r.heldAsCredit) > 0,
      },
    ]),
  );
}

/** Repayments recorded by staff (maker–checker), by the reference they were given. */
export async function manualRepayments(db, providerIds) {
  const request = db.request();
  const names = providerIds.map((id, i) => {
    request.input(`p${i}`, sql.VarChar(64), id);
    return `@p${i}`;
  });
  const rows = await request.query(`
    SELECT UPPER(r.externalReference) AS reference, COUNT(*) AS booked
    FROM dbo.Repayment r JOIN dbo.Loan l ON l.id = r.loanId
    WHERE r.channel = 'MANUAL' AND r.status = 'POSTED' AND l.providerId IN (${names.join(', ')})
    GROUP BY UPPER(r.externalReference)`);
  return new Map(rows.recordset.map((r) => [r.reference, Number(r.booked)]));
}

/** Loans per borrower and product, and what is left as a credit (paid beyond the balance). */
export async function loansOf(db, providerIds) {
  const request = db.request();
  const names = providerIds.map((id, i) => {
    request.input(`p${i}`, sql.VarChar(64), id);
    return `@p${i}`;
  });
  const rows = await request.query(`
    SELECT l.id, l.borrowerId, l.productId, l.providerId, l.status, l.principalAmount, l.creditBalance
    FROM dbo.Loan l WHERE l.providerId IN (${names.join(', ')})`);
  return rows.recordset.map((r) => ({
    id: r.id,
    borrowerId: r.borrowerId,
    productId: r.productId,
    providerId: r.providerId,
    status: r.status,
    principal: cents(r.principalAmount),
    credit: cents(r.creditBalance),
  }));
}

/** A backend CLI command with --json against the stress database: its exit code and output. */
export function cli(env, args) {
  const result = spawnSync(
    process.execPath,
    [path.join('dist', 'cli', 'main.js'), ...args, '--json'],
    {
      cwd: backendRoot,
      env: { ...env, APPCORE_CLI_INVOCATION: 'stress test' },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    // Reported with the raw output.
  }
  return {
    status: result.status,
    json,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim(),
  };
}
