import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney, parseUserAmount } from '#modules/lending/domain/money.js';
import { applyingActor, makerName } from '#modules/lending/kernel/application/actor.js';
import { displayContext, oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import { AccountingUseCases } from './accounting.use-cases.js';
import { LedgerPosting } from './ledger-posting.service.js';

export const CAPITAL_ACTION = 'lending.accounting.capital';
export const TAX_REMITTANCE_ACTION = 'lending.accounting.tax-remittance';

export interface CapitalPayload {
  providerId: string;
  direction: 'INJECT' | 'WITHDRAW';
  amount: string;
  reference: string;
  note?: string | null;
}

export interface TaxRemittancePayload {
  providerId: string;
  amount: string;
  reference: string;
}

function amountOf(value: string) {
  const amount = parseUserAmount(value);
  if (amount === null) {
    throw new ApiError(400, 'Enter a positive amount with at most two decimals.', 'amount');
  }
  return amount;
}

/**
 * Maker–checker for the two postings staff make by hand. Both are always
 * under four-eyes control (there is no direct path), confined to the
 * provider's own checkers, and posted as the checker who approved them.
 */
@Injectable()
export class AccountingApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly accounting: AccountingUseCases,
    private readonly posting: LedgerPosting,
    private readonly settings: LendingSettings,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
  ) {}

  private async provider(id: string) {
    const name = await this.directory.providerName(id);
    if (!name) throw new ApiError(404, 'Provider not found.');
    return name;
  }

  onModuleInit(): void {
    const capital: ApprovalHandler<CapitalPayload> = {
      action: CAPITAL_ACTION,
      resourceType: 'LoanProvider',
      checkerPermissions: lendingCheckers('accounting'),
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.providerId }),
      describe: async (p, maker) => {
        assertWholeProvider(maker, p.providerId, 'Provider');
        const name = await this.provider(p.providerId);
        const amount = amountOf(p.amount);
        await this.accounting.checkCapital({ ...p, amount, note: p.note ?? undefined });
        return {
          resourceId: p.providerId,
          summary: `${p.direction === 'WITHDRAW' ? 'Withdraw' : 'Inject'} ${p.amount} capital — ${name}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const journal = await this.accounting.postCapital(
          { ...p, amount: amountOf(p.amount), note: p.note ?? undefined },
          applyingActor(maker, context),
        );
        return journal.journalNo;
      },
      present: async (p, request) => {
        const ctx = displayContext(await this.settings.currency());
        const name = await this.directory.providerName(p.providerId);
        const inject = p.direction === 'INJECT';
        const impact = [
          `Posts a journal that ${inject ? 'adds' : 'takes'} ${ctx.money(p.amount)} ${inject ? 'to' : 'from'} the provider's fund.`,
        ];
        if (request.status === 'PENDING') {
          const funds = await this.posting.fundPosition(p.providerId);
          impact.push(
            `Fund cash now: ${formatMoney(funds.cash, ctx.currency)}; available to lend: ${formatMoney(funds.available, ctx.currency)}.`,
          );
        }
        if (!inject) impact.push('Refused when approved if it is more than the fund has available then.');
        return {
          sentence: `Approving will ${inject ? 'add capital to' : 'withdraw capital from'} “${name ?? 'the provider'}”.`,
          impact,
          rows: [
            oneOff('Movement', text(inject ? 'Add capital to the fund' : 'Withdraw capital from the fund')),
            oneOff('Amount', text(ctx.money(p.amount))),
            oneOff('Reference', text(p.reference, { mono: true })),
            oneOff('Note', text(p.note)),
          ],
          comparedWith: null,
          drifted: false,
          subject: name ? { label: 'Provider', name, href: consolePages.provider(p.providerId) } : null,
          reason: null,
        };
      },
    };

    const remittance: ApprovalHandler<TaxRemittancePayload> = {
      action: TAX_REMITTANCE_ACTION,
      resourceType: 'LoanProvider',
      checkerPermissions: lendingCheckers('accounting'),
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.providerId }),
      describe: async (p, maker) => {
        assertWholeProvider(maker, p.providerId, 'Provider');
        const name = await this.provider(p.providerId);
        await this.accounting.checkTaxRemittance({ providerId: p.providerId, amount: amountOf(p.amount), reference: p.reference });
        return {
          resourceId: p.providerId,
          summary: `Remit ${p.amount} tax — ${name}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const journal = await this.accounting.remitTax(
          {
            providerId: p.providerId,
            amount: amountOf(p.amount),
            reference: p.reference,
            requestedBy: makerName(maker, context),
          },
          applyingActor(maker, context),
        );
        return journal.journalNo;
      },
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const name = await this.directory.providerName(p.providerId);
        return {
          sentence: `Approving will remit collected tax for “${name ?? 'the provider'}”.`,
          impact: [`Posts a journal paying ${ctx.money(p.amount)} of collected tax out of the provider's cash.`],
          rows: [
            oneOff('Amount', text(ctx.money(p.amount))),
            oneOff('Reference', text(p.reference, { mono: true })),
          ],
          comparedWith: null,
          drifted: false,
          subject: name ? { label: 'Provider', name, href: consolePages.provider(p.providerId) } : null,
          reason: null,
        };
      },
    };

    this.gate.register(capital as unknown as ApprovalHandler);
    this.gate.register(remittance as unknown as ApprovalHandler);
  }
}
