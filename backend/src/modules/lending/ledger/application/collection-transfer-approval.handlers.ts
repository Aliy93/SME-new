import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { COLLECTION_LABELS, type CollectionComponent } from '#modules/lending/domain/accounting/collections.js';
import { dayToIso, formatDay, isoToDay } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { centsToDecimal, formatMoney, parseUserAmount } from '#modules/lending/domain/money.js';
import { applyingActor, makerName } from '#modules/lending/kernel/application/actor.js';
import { displayContext, oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import { CollectionTransfers, transferResource, type TransferInput } from './collection-transfers.use-cases.js';
import { LedgerPosting } from './ledger-posting.service.js';
import { COLLECTION_TRANSFERS, type CollectionTransferRepository } from './ports/collection-transfer.repository.js';

export const COLLECTION_TRANSFER_ACTION = 'lending.accounting.transfer';
export const COLLECTION_TRANSFER_REVERSAL_ACTION = 'lending.accounting.transfer-reversal';
/** The record type of both requests, so a component has one waiting at a time. */
export const COLLECTION_TRANSFER_RESOURCE = 'CollectionTransfer';

export interface TransferPayload {
  providerId: string;
  component: CollectionComponent;
  amount: string;
  reference: string;
  fromAccount: string;
  toAccount: string;
  transferredOn: string;
  note?: string | null;
}
export interface TransferReversalPayload {
  transferId: string;
  reason: string;
}

function inputOf(p: TransferPayload): TransferInput {
  const amount = parseUserAmount(p.amount);
  if (amount === null) throw new ApiError(400, 'Enter a positive amount with at most two decimals.', 'amount');
  return {
    providerId: p.providerId,
    component: p.component,
    amount,
    reference: p.reference.trim(),
    fromAccount: p.fromAccount.trim(),
    toAccount: p.toAccount.trim(),
    transferDay: isoToDay(p.transferredOn),
    note: p.note?.trim() || null,
  };
}

/** Maker–checker for transfers of collected income and tax; there is no direct path. */
@Injectable()
export class CollectionTransferApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly transfers: CollectionTransfers,
    @Inject(COLLECTION_TRANSFERS) private readonly repository: CollectionTransferRepository,
    private readonly posting: LedgerPosting,
    private readonly settings: LendingSettings,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
  ) {}

  onModuleInit(): void {
    const transfer: ApprovalHandler<TransferPayload> = {
      action: COLLECTION_TRANSFER_ACTION,
      resourceType: COLLECTION_TRANSFER_RESOURCE,
      checkerPermissions: lendingCheckers('accounting'),
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.providerId }),
      describe: async (p, maker) => {
        assertWholeProvider(maker, p.providerId, 'Provider');
        const name = await this.directory.providerName(p.providerId);
        if (!name) throw new ApiError(404, 'Provider not found.');
        await this.transfers.check(inputOf(p));
        return {
          resourceId: transferResource(p.providerId, p.component),
          summary: `Transfer ${p.amount} of collected ${COLLECTION_LABELS[p.component].toLowerCase()} — ${name}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) =>
        (await this.transfers.record(inputOf(p), makerName(maker, context), applyingActor(maker, context))).journalNo,
      present: async (p, request) => {
        const ctx = displayContext(await this.settings.currency());
        const name = await this.directory.providerName(p.providerId);
        const label = COLLECTION_LABELS[p.component];
        const impact = [`Posts a journal that takes ${ctx.money(p.amount)} out of the provider’s fund.`];
        if (request.status === 'PENDING') {
          const available = await this.posting.collected(p.providerId, p.component);
          impact.push(`Collected ${label.toLowerCase()} left to transfer now: ${formatMoney(available, ctx.currency)}.`);
        }
        impact.push(
          'Refused when approved if less than that is left then.',
          'Check the amount and the reference against the bank’s transfer first.',
        );
        return {
          sentence: `Approving will record a transfer of collected ${label.toLowerCase()} for “${name ?? 'the provider'}”.`,
          impact,
          rows: [
            oneOff('What', text(label)),
            oneOff('Amount', text(ctx.money(p.amount))),
            oneOff('From account', text(p.fromAccount, { mono: true })),
            oneOff('To account', text(p.toAccount, { mono: true })),
            oneOff('Bank reference', text(p.reference, { mono: true })),
            oneOff('Transferred on', text(formatDay(isoToDay(p.transferredOn)))),
            oneOff('Note', text(p.note)),
          ],
          comparedWith: null,
          drifted: false,
          subject: name ? { label: 'Provider', name, href: consolePages.provider(p.providerId) } : null,
          reason: null,
        };
      },
    };

    const reversal: ApprovalHandler<TransferReversalPayload> = {
      action: COLLECTION_TRANSFER_REVERSAL_ACTION,
      resourceType: COLLECTION_TRANSFER_RESOURCE,
      checkerPermissions: lendingCheckers('accounting'),
      mandatory: true,
      scope: async (p) => ({ providerId: (await this.repository.find(p.transferId))?.providerId ?? null }),
      describe: async (p, maker) => {
        const found = await this.transfers.find(maker, p.transferId);
        if (found.status !== 'POSTED') throw new ApiError(409, 'This transfer has already been reversed.');
        return {
          resourceId: found.id,
          summary: `Reverse transfer ${found.reference} of ${centsToDecimal(found.amount)} — ${found.providerName}`,
          before: { status: 'POSTED' },
          after: { status: 'REVERSED', reason: p.reason },
        };
      },
      execute: async (p, maker, context) =>
        (await this.transfers.reverse(p.transferId, p.reason, applyingActor(maker, context))).journalNo,
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const found = await this.repository.find(p.transferId);
        return {
          sentence: 'Approving will reverse this transfer.',
          impact: [
            'Posts a reversing journal: the money is in the fund again and can be transferred again.',
            'It moves no money at the bank: reverse it there too.',
          ],
          rows: found
            ? [
                oneOff('What', text(COLLECTION_LABELS[found.component])),
                oneOff('Amount', text(formatMoney(found.amount, ctx.currency))),
                oneOff('Bank reference', text(found.reference, { mono: true })),
                oneOff('Transferred on', text(dayToIso(found.transferDay))),
                oneOff('Recorded by', text(found.requestedBy)),
              ]
            : [],
          comparedWith: null,
          drifted: found?.status !== 'POSTED',
          subject: found
            ? { label: 'Provider', name: found.providerName, href: consolePages.provider(found.providerId) }
            : null,
          reason: p.reason,
        };
      },
    };

    this.gate.register(transfer as unknown as ApprovalHandler);
    this.gate.register(reversal as unknown as ApprovalHandler);
  }
}
