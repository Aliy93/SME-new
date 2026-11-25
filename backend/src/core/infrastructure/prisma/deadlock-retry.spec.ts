import { describe, expect, it, vi } from 'vitest';
import { AppError } from '#core/domain/errors/app-error.js';
import { ErrorCode } from '#core/domain/errors/error-codes.js';
import { Prisma } from '#generated/prisma/client.js';
import { DeadlockVictimError, isDeadlock, withDeadlockRetry } from './deadlock-retry.js';
import { PrismaTransactionManager } from './prisma-transaction.manager.js';

const known = (code: string, message = 'x') =>
  new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: '7' });
const deadlock = () => known('P2034');

describe('a deadlock', () => {
  it('is recognised however it was wrapped', () => {
    expect(isDeadlock(deadlock())).toBe(true);
    expect(isDeadlock(known('P2010', 'Raw query failed. Code: `1205`. Message: ...'))).toBe(true);
    expect(
      isDeadlock(
        new Prisma.PrismaClientKnownRequestError('Raw query failed.', {
          code: 'P2010',
          clientVersion: '7',
          meta: { driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } } },
        }),
      ),
    ).toBe(true);
    expect(isDeadlock(new AppError(ErrorCode.CONCURRENCY_CONFLICT, { cause: deadlock() }))).toBe(true);
    expect(isDeadlock(new Error('outer', { cause: new Error('inner', { cause: new DeadlockVictimError('x') }) }))).toBe(true);
  });

  it('is not any other conflict', () => {
    for (const error of [
      known('P2002'),
      known('P2010', 'Raw query failed. Code: `547`.'),
      new AppError(ErrorCode.CONCURRENCY_CONFLICT, {}),
      new Error('deadlock'),
      null,
      'P2034',
    ]) {
      expect(isDeadlock(error)).toBe(false);
    }
  });
});

describe('withDeadlockRetry', () => {
  it('starts over up to twice, then gives up', async () => {
    let calls = 0;
    const retried = vi.fn();
    await expect(
      withDeadlockRetry(() => (++calls < 3 ? Promise.reject(deadlock()) : Promise.resolve('ok')), retried),
    ).resolves.toBe('ok');
    expect(retried.mock.calls).toEqual([[1], [2]]);
    calls = 0;
    await expect(withDeadlockRetry(() => (calls++, Promise.reject(deadlock())))).rejects.toThrow();
    expect(calls).toBe(3);
  });

  it('never repeats work that failed for another reason', async () => {
    let calls = 0;
    await expect(withDeadlockRetry(() => (calls++, Promise.reject(known('P2002'))))).rejects.toThrow();
    expect(calls).toBe(1);
  });
});

describe('a transaction', () => {
  const manager = (inTransaction: boolean, outcomes: Array<Error | string>) => {
    const transaction = vi.fn(() => {
      const next = outcomes.shift()!;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    });
    return { transaction, tx: new PrismaTransactionManager({ inTransaction, transaction } as never) };
  };

  it('starts over only when it asked to', async () => {
    const plain = manager(false, [deadlock(), 'done']);
    await expect(plain.tx.run(() => Promise.resolve(''))).rejects.toMatchObject({ code: 'CONCURRENCY_CONFLICT' });
    const asked = manager(false, [deadlock(), 'done']);
    await expect(asked.tx.run(() => Promise.resolve(''), { retryDeadlocks: true })).resolves.toBe('done');
    expect(asked.transaction).toHaveBeenCalledTimes(2);
  });

  it('leaves it to the outermost one, which was rolled back', async () => {
    const nested = manager(true, [deadlock(), 'done']);
    await expect(nested.tx.run(() => Promise.resolve(''), { retryDeadlocks: true })).rejects.toThrow();
    expect(nested.transaction).toHaveBeenCalledOnce();
  });
});
