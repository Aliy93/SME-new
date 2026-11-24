import { AsyncLocalStorage } from 'node:async_hooks';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaMssql } from '@prisma/adapter-mssql';
import { Prisma, PrismaClient } from '#generated/prisma/client.js';
import type { TransactionOptions } from '#core/application/ports/transaction.port.js';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { toMssqlConfig } from './sqlserver-url.js';

export type DbClient = Prisma.TransactionClient;

/**
 * Owns the PrismaClient (SQL Server driver adapter, Prisma 7+) and provides an ambient
 * transaction mechanism: code running inside `transaction()` automatically gets
 * the transactional client from `db`, so repositories never pass a handle around.
 *
 * Composition, not inheritance: Prisma 7 returns a Proxy from its constructor,
 * so subclass accessors would not see the model delegates.
 */
@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly txStorage = new AsyncLocalStorage<DbClient>();
  /** Work queued by afterCommit() for the transaction in progress. */
  private readonly commitHooks = new AsyncLocalStorage<Array<() => void | Promise<void>>>();
  /** Root client — bypasses any ambient transaction (e.g. for audit writes). */
  readonly client: PrismaClient;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = new PrismaClient({
      adapter: new PrismaMssql(toMssqlConfig(config.database.url, config.database.poolMax)),
    });
  }

  /** Active transactional client if inside a transaction, otherwise the root client. */
  get db(): DbClient {
    return this.txStorage.getStore() ?? this.client;
  }

  get inTransaction(): boolean {
    return this.txStorage.getStore() !== undefined;
  }

  async transaction<T>(work: () => Promise<T>, options: TransactionOptions = {}): Promise<T> {
    // Nested calls join the outer transaction.
    if (this.inTransaction) return work();
    const hooks: Array<() => void | Promise<void>> = [];
    const result = await this.client.$transaction(
      (tx) => this.commitHooks.run(hooks, () => this.txStorage.run(tx, work)),
      {
        isolationLevel: options.isolationLevel
          ? Prisma.TransactionIsolationLevel[options.isolationLevel]
          : undefined,
        timeout: options.timeoutMs,
        maxWait: options.maxWaitMs,
      },
    );
    for (const hook of hooks) await this.runHook(hook);
    return result;
  }

  /** See TransactionManager.afterCommit. */
  afterCommit(work: () => void | Promise<void>): void {
    const pending = this.inTransaction ? this.commitHooks.getStore() : undefined;
    if (pending) pending.push(work);
    else void this.runHook(work);
  }

  private async runHook(work: () => void | Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error({ err: error }, 'After-commit work failed');
    }
  }

  async onModuleInit(): Promise<void> {
    await this.client.$connect();
    this.logger.log('Database connection established');
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.$disconnect();
  }

  async ping(): Promise<boolean> {
    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
