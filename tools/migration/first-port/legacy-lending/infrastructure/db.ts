import { AsyncLocalStorage } from 'node:async_hooks';
import type { PrismaClient } from '#generated/prisma/client.js';

/**
 * The lending module's database handle.
 *
 * The lending services were written as functions around one Prisma client
 * (`prisma.loan.findMany`, `prisma.$transaction(async (tx) => …)`), and they are
 * kept that way: the arithmetic and the order of the writes are the product.
 * AppCore owns the connection (PrismaService); the lending module binds it here
 * when it starts, and everything below reaches it through `prisma`.
 *
 * Two things are added around `$transaction`:
 *   • the timeouts the lending book needs (a nightly accrual pass over a large
 *     book outlives Prisma's 5 s default);
 *   • a commit hook, so audit entries written inside a transaction reach the
 *     audit trail only if the transaction commits (see audit-log.ts).
 */

const TRANSACTION_DEFAULTS = { maxWait: 10_000, timeout: 30_000 } as const;

type AfterCommit = () => void | Promise<void>;

const commitHooks = new AsyncLocalStorage<AfterCommit[]>();

let client: PrismaClient | null = null;

export function bindLendingDb(prismaClient: PrismaClient): void {
  client = prismaClient;
}

export function isLendingDbBound(): boolean {
  return client !== null;
}

function logHookFailure(error: unknown): void {
  console.error('[lending] after-commit hook failed', error);
}

/**
 * Runs `hook` once the surrounding lending transaction has committed, or at
 * once when there is none. A rolled-back transaction drops its hooks.
 */
export function afterCommit(hook: AfterCommit): void {
  const pending = commitHooks.getStore();
  if (pending) pending.push(hook);
  else void Promise.resolve().then(hook).catch(logHookFailure);
}

function requireClient(): PrismaClient {
  if (!client) {
    throw new Error('The lending database handle was used before the lending module started.');
  }
  return client;
}

type RawTransaction = (arg: unknown, options?: Record<string, unknown>) => Promise<unknown>;

async function transaction(arg: unknown, options?: Record<string, unknown>): Promise<unknown> {
  const db = requireClient();
  const run = (db as unknown as { $transaction: RawTransaction }).$transaction.bind(db);
  if (typeof arg !== 'function') return run(arg, options);
  // A nested call is a second, independent transaction (as it always was);
  // its hooks run when it commits, not when the outer one does.
  const hooks: AfterCommit[] = [];
  const work = arg as (tx: unknown) => Promise<unknown>;
  const result = await run((tx: unknown) => commitHooks.run(hooks, () => work(tx)), {
    ...TRANSACTION_DEFAULTS,
    ...options,
  });
  for (const hook of hooks) {
    try {
      await hook();
    } catch (error) {
      logHookFailure(error);
    }
  }
  return result;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property) {
    if (property === '$transaction') return transaction;
    const db = requireClient();
    const value: unknown = Reflect.get(db, property, db);
    return typeof value === 'function'
      ? (value as (...args: unknown[]) => unknown).bind(db)
      : value;
  },
});
