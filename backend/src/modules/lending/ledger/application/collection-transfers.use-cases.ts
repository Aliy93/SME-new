import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import {
  COLLECTION_ACCOUNT,
  COLLECTION_COMPONENTS,
  COLLECTION_LABELS,
  type CollectionComponent,
} from '#modules/lending/domain/accounting/collections.js';
import { dayToIso, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, formatMoney, type Cents } from '#modules/lending/domain/money.js';
import { normalizeReference } from '#modules/lending/domain/payment-reference.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import type { PostedJournal } from '../domain/journal.js';
import { LedgerPosting } from './ledger-posting.service.js';
import {
  COLLECTION_TRANSFERS,
  type CollectionTransferRecord,
  type CollectionTransferRepository,
  type TransferFilter,
} from './ports/collection-transfer.repository.js';

export interface TransferInput {
  providerId: string;
  component: CollectionComponent;
  amount: Cents;
  reference: string;
  fromAccount: string | null;
  toAccount: string | null;
  transferDay: Day;
  note: string | null;
}

export interface ComponentPosition {
  component: CollectionComponent;
  /** The account's balance: collected and not transferred. */
  available: Cents;
  transferred: Cents;
  /** The request waiting for a checker, if any: only one at a time. */
  pendingApprovalId: string | null;
  lastAccounts: { fromAccount: string; toAccount: string } | null;
}

/** Only one transfer of a component waits for a checker at a time: the approval's record. */
export const transferResource = (providerId: string, component: CollectionComponent): string =>
  `${providerId}:${component}`;

/**
 * The register of collected interest, fees, penalties and tax moved out of a
 * provider's loan fund. What can be transferred is the balance of the ledger
 * account the income was set aside on, read again under the fund's lock when
 * the transfer posts: two people can never move the same money.
 */
@Injectable()
export class CollectionTransfers {
  constructor(
    @Inject(COLLECTION_TRANSFERS) private readonly transfers: CollectionTransferRepository,
    private readonly posting: LedgerPosting,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
  ) {}

  async positions(principal: Principal, providerId: string): Promise<Array<Omit<ComponentPosition, 'pendingApprovalId'>>> {
    assertWholeProvider(principal, providerId, 'Provider');
    const [standing, recent] = await Promise.all([
      this.transfers.standing(providerId),
      this.transfers.recentAccounts(providerId),
    ]);
    return Promise.all(
      COLLECTION_COMPONENTS.map(async (component) => {
        const accounts = recent.find((r) => r.component === component);
        return {
          component,
          available: await this.posting.collected(providerId, component),
          transferred: standing.get(component) ?? 0,
          lastAccounts: accounts ? { fromAccount: accounts.fromAccount, toAccount: accounts.toAccount } : null,
        };
      }),
    );
  }

  page(principal: Principal, filter: TransferFilter, skip: number, take: number) {
    assertWholeProvider(principal, filter.providerId, 'Provider');
    return this.transfers.page(filter, skip, take);
  }

  async find(principal: Principal, id: string): Promise<CollectionTransferRecord> {
    const transfer = await this.transfers.find(id);
    if (!transfer) throw new ApiError(404, 'Transfer not found.');
    assertWholeProvider(principal, transfer.providerId, 'Transfer');
    return transfer;
  }

  /** Everything a checker would find wrong, told to the maker at once. */
  async check(input: TransferInput): Promise<void> {
    if (input.amount <= 0) throw new ApiError(400, 'Amount must be positive.', 'amount');
    if (input.transferDay > today()) throw new ApiError(400, 'A transfer cannot be dated in the future.', 'transferredOn');
    if (input.fromAccount && input.fromAccount === input.toAccount) {
      throw new ApiError(400, 'The two accounts are the same.', 'toAccount');
    }
    await this.assertReferenceFree(input.reference);
    const available = await this.posting.collected(input.providerId, input.component);
    if (input.amount > available) {
      throw new ApiError(
        409,
        `Only ${formatMoney(Math.max(0, available))} of collected ${COLLECTION_LABELS[input.component].toLowerCase()} is left to transfer.`,
        'amount',
      );
    }
    const funds = await this.posting.fundPosition(input.providerId);
    if (input.amount > funds.available) {
      throw new ApiError(409, 'The fund does not hold that much: part of it is lent out or reserved.', 'amount');
    }
  }

  private async assertReferenceFree(reference: string): Promise<string> {
    const key = normalizeReference(reference);
    if (!key) throw new ApiError(400, 'Enter the transfer’s reference.', 'reference');
    const taken = await this.transfers.findByReference(key);
    if (taken) {
      throw new ApiError(409, `Reference ${reference} is already on a transfer of ${formatMoney(taken.amount)}.`, 'reference');
    }
    return key;
  }

  record(input: TransferInput, maker: string, actor: LendingActor): Promise<PostedJournal> {
    return this.tx.run(async () => {
      await this.locks.acquire(lockNames.providerFunds(input.providerId));
      await this.check(input);
      const referenceKey = await this.assertReferenceFree(input.reference);
      const tax = input.component === 'TAX';
      const journal = await this.posting.post({
        providerId: input.providerId,
        businessDay: today(),
        type: tax ? 'TAX_REMITTANCE' : 'COLLECTION_TRANSFER',
        description:
          `${tax ? 'Tax remitted' : `Collected ${COLLECTION_LABELS[input.component].toLowerCase()} transferred`} ${input.reference}${input.note ? ` — ${input.note}` : ''}`.slice(0, 500),
        idempotencyKey: `COLLECTION_TRANSFER:${globalThis.crypto.randomUUID()}`,
        createdById: actor.id,
        lines: [
          { account: COLLECTION_ACCOUNT[input.component], debit: input.amount },
          { account: 'CASH', credit: input.amount },
        ],
      });
      const { id } = await this.transfers.create({
        ...input,
        referenceKey,
        journalId: journal.id,
        requestedBy: maker,
        approvedBy: actor.name ?? actor.id,
      });
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        action: 'COLLECTION_TRANSFER_POSTED',
        entity: 'CollectionTransfer',
        entityId: id,
        details: {
          providerId: input.providerId,
          component: input.component,
          amount: centsToDecimal(input.amount),
          reference: input.reference,
          fromAccount: input.fromAccount,
          toAccount: input.toAccount,
          transferredOn: dayToIso(input.transferDay),
          journalNo: journal.journalNo,
          requestedBy: maker,
        },
      });
      return journal;
    }, RETRY_DEADLOCKS);
  }

  /** A transfer recorded by mistake: the money is in the fund again and can be transferred. */
  reverse(id: string, reason: string, actor: LendingActor): Promise<PostedJournal> {
    return this.tx.run(async () => {
      const header = await this.transfers.find(id);
      if (!header) throw new ApiError(404, 'Transfer not found.');
      await this.locks.acquire(lockNames.providerFunds(header.providerId));
      if (header.status !== 'POSTED') throw new ApiError(409, 'This transfer has already been reversed.');
      const journal = await this.posting.reverse(header.journalId, {
        businessDay: today(),
        description: `Transfer ${header.reference} reversed: ${reason}`.slice(0, 500),
        createdById: actor.id,
      });
      const done = await this.transfers.markReversed(id, {
        journalNo: journal.journalNo,
        reason,
        by: actor.name ?? actor.id,
        at: new Date(),
        freedReferenceKey: `${header.referenceKey}|${id}`,
      });
      if (!done) throw new ApiError(409, 'This transfer has already been reversed.');
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        action: 'COLLECTION_TRANSFER_REVERSED',
        entity: 'CollectionTransfer',
        entityId: id,
        details: {
          component: header.component,
          amount: centsToDecimal(header.amount),
          reference: header.reference,
          reason,
          journalNo: journal.journalNo,
        },
      });
      return journal;
    }, RETRY_DEADLOCKS);
  }
}
