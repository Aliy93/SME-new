import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import {
  isDebitNormal,
  type SystemAccountKey,
} from '#modules/lending/domain/accounting/chart.js';
import { dayToIso, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, type Cents } from '#modules/lending/domain/money.js';
import { normalizeReference } from '#modules/lending/domain/payment-reference.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import {
  assertEveryBranch,
  assertProviderAccess,
  assertWholeProvider,
  providerScopeOf,
} from '#modules/lending/kernel/application/staff-scope.js';
import type { FundPosition, PostedJournal } from '../domain/journal.js';
import { LedgerPosting } from './ledger-posting.service.js';
import { COLLECTION_TRANSFERS, type CollectionTransferRepository } from './ports/collection-transfer.repository.js';
import {
  LEDGER_QUERIES,
  type AccountRow,
  type JournalRow,
  type LedgerQueries,
} from './ports/ledger-queries.port.js';

export interface LedgerCheck {
  providerId: string;
  providerName: string;
  check: string;
  expected: Cents;
  actual: Cents;
  ok: boolean;
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  debit: Cents;
  credit: Cents;
}

export interface GeneralLedger {
  account: { id: string; code: string; name: string; type: string; provider: string };
  openingBalance: Cents;
  closingBalance: Cents;
  rows: Array<{
    date: string;
    journalNo: string;
    type: string;
    description: string;
    debit: Cents;
    credit: Cents;
    balance: Cents;
  }>;
}

export interface CapitalInput {
  providerId: string;
  amount: Cents;
  direction: 'INJECT' | 'WITHDRAW';
  reference: string;
  note?: string;
}

/**
 * Accounting: the chart of accounts, journals, trial balance, the ledger's
 * self-verification, general ledger by account, and the two postings staff
 * make by hand (capital movements and tax remittances, both maker–checker).
 */
@Injectable()
export class AccountingUseCases {
  constructor(
    @Inject(LEDGER_QUERIES) private readonly queries: LedgerQueries,
    private readonly posting: LedgerPosting,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
    @Inject(COLLECTION_TRANSFERS) private readonly transfers: CollectionTransferRepository,
  ) {}

  /** Providers the caller may see the books of. */
  providers(principal: Principal) {
    assertEveryBranch(principal);
    return this.queries.providers(providerScopeOf(principal));
  }

  async overview(
    principal: Principal,
    providerId: string,
  ): Promise<{ funds: FundPosition; taxPayable: Cents }> {
    assertWholeProvider(principal, providerId, 'Provider');
    const [funds, taxPayable] = await Promise.all([
      this.posting.fundPosition(providerId),
      this.posting.taxPayable(providerId),
    ]);
    return { funds, taxPayable };
  }

  accounts(principal: Principal, providerId: string): Promise<AccountRow[]> {
    assertWholeProvider(principal, providerId, 'Provider');
    return this.queries.accounts(providerId);
  }

  journals(
    principal: Principal,
    query: { providerId: string; from: Day; to: Day; type?: string; page: number; pageSize: number },
  ): Promise<{ rows: JournalRow[]; total: number }> {
    assertWholeProvider(principal, query.providerId, 'Provider');
    return this.queries.journals(query);
  }

  /** Account balances as of the end of `asOfDay`, as debit and credit columns. */
  async trialBalance(principal: Principal, providerId: string, asOfDay: Day): Promise<TrialBalanceRow[]> {
    assertWholeProvider(principal, providerId, 'Provider');
    const accounts = await this.queries.accountSums(providerId, asOfDay);
    return accounts.map((account) => {
      const net = account.debit - account.credit;
      return {
        accountId: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        debit: net > 0 ? net : 0,
        credit: net < 0 ? -net : 0,
      };
    });
  }

  /**
   * Proves the books are sound, provider by provider: total debits equal total
   * credits; every cached balance equals the sum of its own lines; every
   * control account equals the loan sub-ledger it summarises. Any row with
   * `ok: false` is a defect, not a rounding difference.
   */
  async verify(principal: Principal | null, providerId?: string): Promise<LedgerCheck[]> {
    if (principal) assertEveryBranch(principal);
    if (principal) assertEveryBranch(principal);
    if (principal && providerId) assertProviderAccess(principal, providerId, 'Provider');
    const scope = principal ? providerScopeOf(principal) : null;
    const providers = await this.queries.providers(scope ?? providerId ?? null);
    const results: LedgerCheck[] = [];

    for (const provider of providers) {
      const accounts = await this.queries.accountSums(provider.id);
      let totalDebit = 0;
      let totalCredit = 0;
      const balanceByKey = new Map<string, Cents>();
      const rows: LedgerCheck[] = [];
      for (const account of accounts) {
        totalDebit += account.debit;
        totalCredit += account.credit;
        const fromLines = isDebitNormal(account.type)
          ? account.debit - account.credit
          : account.credit - account.debit;
        balanceByKey.set(account.systemKey, fromLines);
        rows.push({
          providerId: provider.id,
          providerName: provider.name,
          check: `Balance of ${account.name} matches its lines`,
          expected: fromLines,
          actual: account.balance,
          ok: fromLines === account.balance,
        });
      }
      results.push({
        providerId: provider.id,
        providerName: provider.name,
        check: 'Total debits equal total credits',
        expected: totalDebit,
        actual: totalCredit,
        ok: totalDebit === totalCredit,
      });
      results.push(...rows);

      const loans = await this.queries.loanSubledger(provider.id);
      const subledger: Array<[SystemAccountKey, string, Cents]> = [
        ['LOANS_RECEIVABLE', 'Loans receivable equals outstanding principal', loans.principal],
        ['INTEREST_RECEIVABLE', 'Interest receivable equals outstanding interest', loans.interest],
        ['FEE_RECEIVABLE', 'Fee receivable equals outstanding fees', loans.fee],
        ['PENALTY_RECEIVABLE', 'Penalty receivable equals outstanding penalties', loans.penalty],
        ['TAX_RECEIVABLE', 'Tax receivable equals outstanding tax', loans.tax],
        ['BORROWER_CREDITS', 'Overpayments equal borrower credit balances', loans.credit],
        [
          'COLLECTED_INCOME',
          'Income set aside equals what is left to transfer and what was transferred',
          -(
            (balanceByKey.get('COLLECTED_INTEREST') ?? 0) +
            (balanceByKey.get('COLLECTED_FEE') ?? 0) +
            (balanceByKey.get('COLLECTED_PENALTY') ?? 0) +
            (await this.transferredIncome(provider.id))
          ),
        ],
      ];
      for (const [key, check, expected] of subledger) {
        const actual = balanceByKey.get(key) ?? 0;
        results.push({
          providerId: provider.id,
          providerName: provider.name,
          check,
          expected,
          actual,
          ok: expected === actual,
        });
      }
    }
    return results;
  }

  /** Collected income the register says has been transferred (tax is a liability of its own). */
  private async transferredIncome(providerId: string): Promise<Cents> {
    const standing = await this.transfers.standing(providerId);
    return (['INTEREST', 'FEE', 'PENALTY'] as const).reduce((sum, c) => sum + (standing.get(c) ?? 0), 0);
  }

  async generalLedger(principal: Principal, accountId: string, from: Day, to: Day): Promise<GeneralLedger> {
    const account = await this.queries.account(accountId);
    if (!account) throw new ApiError(404, 'Account not found.');
    assertWholeProvider(principal, account.providerId, 'Account');
    const debitNormal = isDebitNormal(account.type);
    const signed = (debit: Cents, credit: Cents) => (debitNormal ? debit - credit : credit - debit);
    const opening = await this.queries.sumsBefore(accountId, from);
    const openingBalance = signed(opening.debit, opening.credit);
    let running = openingBalance;
    const lines = await this.queries.lines(accountId, from, to, 20_000);
    const rows = lines.map((line) => {
      running += signed(line.debit, line.credit);
      return {
        date: dayToIso(line.businessDay),
        journalNo: line.journalNo,
        type: line.type,
        description: line.memo ? `${line.description} — ${line.memo}` : line.description,
        debit: line.debit,
        credit: line.credit,
        balance: running,
      };
    });
    return {
      account: {
        id: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        provider: account.providerName,
      },
      openingBalance,
      closingBalance: running,
      rows,
    };
  }

  /** Records an export in the audit trail (exports carry the whole book). */
  async recordExport(principal: Principal, action: string, details: Record<string, unknown>) {
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action,
      details,
    });
  }

  // ── Postings (applied by the approval handlers) ───────────────────────────

  /** Validates a capital request now, so the maker sees mistakes at once. */
  async checkCapital(input: CapitalInput): Promise<void> {
    if (input.amount <= 0) throw new ApiError(400, 'Amount must be positive.', 'amount');
    // Told now rather than when the checker's approval fails: the journal is keyed on the reference.
    if (await this.posting.find(`CAPITAL:${input.providerId}:${input.reference}`)) {
      throw new ApiError(409, `Reference ${input.reference} has already been posted.`, 'reference');
    }
    if (input.direction === 'WITHDRAW') {
      const funds = await this.posting.fundPosition(input.providerId);
      if (input.amount > funds.available) {
        throw new ApiError(409, 'The withdrawal is more than the funds not already lent out or reserved.');
      }
    }
  }

  postCapital(input: CapitalInput, actor: LendingActor): Promise<PostedJournal> {
    return this.tx.run(async () => {
      if (input.amount <= 0) throw new ApiError(400, 'Amount must be positive.');
      await this.locks.acquire(lockNames.providerFunds(input.providerId));
      if (input.direction === 'WITHDRAW') {
        const funds = await this.posting.fundPosition(input.providerId);
        if (input.amount > funds.available) {
          throw new ApiError(409, 'The withdrawal is more than the funds not already lent out or reserved.');
        }
      }
      const inject = input.direction === 'INJECT';
      const journal = await this.posting.post({
        providerId: input.providerId,
        businessDay: today(),
        type: 'CAPITAL',
        description:
          `${inject ? 'Capital injection' : 'Capital withdrawal'} ${input.reference}${input.note ? ` — ${input.note}` : ''}`.slice(0, 500),
        idempotencyKey: `CAPITAL:${input.providerId}:${input.reference}`,
        createdById: actor.id,
        lines: inject
          ? [
              { account: 'CASH', debit: input.amount },
              { account: 'CAPITAL', credit: input.amount },
            ]
          : [
              { account: 'CAPITAL', debit: input.amount },
              { account: 'CASH', credit: input.amount },
            ],
      });
      if (journal.duplicate) throw new ApiError(409, `Reference ${input.reference} has already been posted.`);
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        action: inject ? 'CAPITAL_INJECTED' : 'CAPITAL_WITHDRAWN',
        entity: 'LoanProvider',
        entityId: input.providerId,
        details: { amount: centsToDecimal(input.amount), reference: input.reference, journalNo: journal.journalNo },
      });
      return journal;
    }, RETRY_DEADLOCKS);
  }

  async checkTaxRemittance(input: { providerId: string; amount: Cents; reference?: string }): Promise<void> {
    if (input.amount <= 0) throw new ApiError(400, 'Amount must be positive.', 'amount');
    if (input.reference && (await this.posting.find(`TAX_REMITTANCE:${input.providerId}:${input.reference}`))) {
      throw new ApiError(409, `Reference ${input.reference} has already been remitted.`, 'reference');
    }
    if (input.amount > (await this.posting.taxPayable(input.providerId))) {
      throw new ApiError(409, 'The remittance is more than the tax payable balance.');
    }
  }

  remitTax(
    input: { providerId: string; amount: Cents; reference: string; requestedBy: string },
    actor: LendingActor,
  ): Promise<PostedJournal> {
    return this.tx.run(async () => {
      if (input.amount <= 0) throw new ApiError(400, 'Amount must be positive.');
      await this.locks.acquire(lockNames.providerFunds(input.providerId));
      if (input.amount > (await this.posting.taxPayable(input.providerId))) {
        throw new ApiError(409, 'The remittance is more than the tax payable balance.');
      }
      const funds = await this.posting.fundPosition(input.providerId);
      if (input.amount > funds.available) {
        throw new ApiError(409, 'There are not enough available funds to remit this amount.');
      }
      const journal = await this.posting.post({
        providerId: input.providerId,
        businessDay: today(),
        type: 'TAX_REMITTANCE',
        description: `Tax remitted ${input.reference}`.slice(0, 500),
        idempotencyKey: `TAX_REMITTANCE:${input.providerId}:${input.reference}`,
        createdById: actor.id,
        lines: [
          { account: 'TAX_PAYABLE', debit: input.amount },
          { account: 'CASH', credit: input.amount },
        ],
      });
      if (journal.duplicate) throw new ApiError(409, `Reference ${input.reference} has already been remitted.`);
      const referenceKey = normalizeReference(input.reference);
      if (await this.transfers.findByReference(referenceKey)) {
        throw new ApiError(409, `Reference ${input.reference} is already on a transfer.`, 'reference');
      }
      await this.transfers.create({
        providerId: input.providerId,
        component: 'TAX',
        amount: input.amount,
        reference: input.reference,
        referenceKey,
        fromAccount: null,
        toAccount: null,
        transferDay: today(),
        note: null,
        journalId: journal.id,
        requestedBy: input.requestedBy,
        approvedBy: actor.name ?? actor.id,
      });
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        action: 'TAX_REMITTED',
        entity: 'LoanProvider',
        entityId: input.providerId,
        details: { amount: centsToDecimal(input.amount), reference: input.reference, journalNo: journal.journalNo },
      });
      return journal;
    }, RETRY_DEADLOCKS);
  }
}
