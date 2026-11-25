import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import {
  isDebitNormal,
  SYSTEM_ACCOUNTS,
} from '#modules/lending/domain/accounting/chart.js';
import { COLLECTION_ACCOUNT, type CollectionComponent } from '#modules/lending/domain/accounting/collections.js';
import type { Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { Cents } from '#modules/lending/domain/money.js';
import {
  DOCUMENT_NUMBERS,
  type DocumentNumbers,
} from '#modules/lending/kernel/application/ports/document-numbers.port.js';
import {
  LedgerError,
  validateJournalLines,
  type FundPosition,
  type JournalInput,
  type PostedJournal,
} from '../domain/journal.js';
import { LEDGER, type LedgerRepository } from './ports/ledger.repository.js';

/**
 * Posting to the provider books. Every journal is balanced and immutable (a
 * mistake is corrected by its reversal), moves the cached account balances in
 * the same transaction, and posts once per idempotency key.
 */
@Injectable()
export class LedgerPosting {
  constructor(
    @Inject(LEDGER) private readonly ledger: LedgerRepository,
    @Inject(DOCUMENT_NUMBERS) private readonly numbers: DocumentNumbers,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
  ) {}

  /** Creates any system account a provider's book is missing. Idempotent. */
  provisionChart(providerId: string): Promise<number> {
    return this.ledger.provisionChart(providerId, SYSTEM_ACCOUNTS);
  }

  /** Posts a balanced journal, in the caller's transaction (or its own). */
  post(input: JournalInput): Promise<PostedJournal> {
    return this.tx.run(async () => {
      const { lines, total } = validateJournalLines(input.lines);

      const existing = await this.ledger.journalByKey(input.idempotencyKey);
      if (existing) {
        if (existing.providerId !== input.providerId || existing.total !== total) {
          // Same business reference, different money: a conflict for the caller
          // to resolve, never something to post over.
          throw new ApiError(409, 'That reference has already been used for a different posting.');
        }
        return { id: existing.id, journalNo: existing.journalNo, duplicate: true };
      }

      const keys = [...new Set(lines.map((l) => l.account))];
      const accounts = await this.ledger.accounts(input.providerId, keys);
      const byKey = new Map(accounts.map((a) => [a.systemKey, a]));
      for (const key of keys) {
        const account = byKey.get(key);
        if (!account) throw new LedgerError(`Provider ${input.providerId} has no ${key} account.`);
        if (!account.isActive) {
          throw new LedgerError(`Account ${key} is inactive and cannot be posted to.`);
        }
      }

      const journalNo = await this.numbers.next('journal');
      const id = await this.ledger.insertJournal(
        {
          journalNo,
          providerId: input.providerId,
          loanId: input.loanId ?? null,
          businessDay: input.businessDay,
          type: input.type,
          description: input.description,
          idempotencyKey: input.idempotencyKey,
          total,
          reversalOfId: input.reversalOfId ?? null,
          createdById: input.createdById,
        },
        lines.map((line) => ({
          accountId: byKey.get(line.account)!.id,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo,
        })),
      );

      const net = new Map<string, Cents>();
      for (const line of lines) {
        const account = byKey.get(line.account)!;
        const signed = isDebitNormal(account.type) ? line.debit - line.credit : line.credit - line.debit;
        net.set(account.id, (net.get(account.id) ?? 0) + signed);
      }
      for (const [accountId, amount] of net) {
        if (amount !== 0) await this.ledger.moveBalance(accountId, amount);
      }
      return { id, journalNo, duplicate: false };
    });
  }

  /** The journal posted for a business event, if any. */
  async find(idempotencyKey: string): Promise<string | null> {
    return (await this.ledger.journalByKey(idempotencyKey))?.id ?? null;
  }

  /** Posts the mirror image of a journal. */
  async reverse(
    journalId: string,
    input: { businessDay: Day; description: string; createdById: string; idempotencyKey?: string },
  ): Promise<PostedJournal> {
    const original = await this.ledger.journalForReversal(journalId);
    if (!original) throw new LedgerError('Journal to reverse was not found.');
    return this.post({
      providerId: original.providerId,
      loanId: original.loanId,
      businessDay: input.businessDay,
      type: 'REVERSAL',
      description: input.description,
      idempotencyKey: input.idempotencyKey ?? `REVERSAL:${journalId}`,
      createdById: input.createdById,
      reversalOfId: journalId,
      lines: original.lines.map((line) => ({
        account: line.account,
        debit: line.credit,
        credit: line.debit,
        memo: line.memo ?? undefined,
      })),
    });
  }

  /**
   * Takes a loan off the books: one journal with the mirror image of what all
   * its journals add up to. Nothing to post when they already net to zero.
   */
  async reverseLoan(
    loan: { id: string; providerId: string },
    input: { businessDay: Day; description: string; createdById: string; idempotencyKey: string },
  ): Promise<PostedJournal | null> {
    const net = await this.ledger.loanNet(loan.id);
    if (net.length === 0) return null;
    return this.post({
      providerId: loan.providerId,
      loanId: loan.id,
      businessDay: input.businessDay,
      type: 'REVERSAL',
      description: input.description,
      idempotencyKey: input.idempotencyKey,
      createdById: input.createdById,
      lines: net.map((line) => ({ account: line.account, debit: line.credit, credit: line.debit })),
    });
  }

  /** Cash in the fund, principal reserved for unconfirmed loans, and what is left to lend. */
  async fundPosition(providerId: string): Promise<FundPosition> {
    const [cash, reserved] = await Promise.all([
      this.ledger.balanceOf(providerId, 'CASH'),
      this.ledger.reservedFunds(providerId),
    ]);
    return { cash, reserved, available: cash - reserved };
  }

  taxPayable(providerId: string): Promise<Cents> {
    return this.ledger.balanceOf(providerId, 'TAX_PAYABLE');
  }

  /** What is collected and not transferred yet (negative after a transferred payment was reversed). */
  collected(providerId: string, component: CollectionComponent): Promise<Cents> {
    return this.ledger.balanceOf(providerId, COLLECTION_ACCOUNT[component]);
  }
}
