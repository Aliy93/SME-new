import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ConcurrencyError } from '#core/domain/errors/app-error.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  assertProviderAccess,
  isConfined,
  providerScopeOf,
  unitsOf,
} from '#modules/lending/kernel/application/staff-scope.js';
import { AccountingUseCases } from '#modules/lending/ledger/application/accounting.use-cases.js';
import { LedgerPosting } from '#modules/lending/ledger/application/ledger-posting.service.js';
import type { FundPosition } from '#modules/lending/ledger/domain/journal.js';
import {
  PROVIDERS,
  TERMS,
  type ProviderRepository,
  type TermsRepository,
  type TermsVersionRecord,
} from '../domain/catalogue.repositories.js';
import { LoanProvider, providerDefaults, type ProviderDetails } from '../domain/provider.entity.js';
import {
  CATALOGUE_QUERIES,
  type CatalogueQueries,
  type ProviderFigures,
} from './ports/catalogue-queries.port.js';

export interface ProviderListItem {
  provider: LoanProvider;
  figures: ProviderFigures;
}

export interface ProviderView {
  provider: LoanProvider;
  products: Array<{ id: string; name: string; code: string; status: string }>;
  terms: TermsVersionRecord[];
  /** Null for staff of some branches: a fund has no branches. */
  funds: FundPosition | null;
}

/**
 * Providers: the lenders on the platform. Creating one also opens its book
 * (chart of accounts). Every change is maker–checker (see the approval
 * handlers); these methods are what the handlers apply.
 */
@Injectable()
export class ProvidersUseCases {
  constructor(
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(TERMS) private readonly terms: TermsRepository,
    @Inject(CATALOGUE_QUERIES) private readonly queries: CatalogueQueries,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly ledger: LedgerPosting,
    private readonly audit: LendingAuditTrail,
    private readonly accounting: AccountingUseCases,
  ) {}

  async list(principal: Principal): Promise<ProviderListItem[]> {
    const providers = await this.providers.list(providerScopeOf(principal));
    const figures = await this.queries.providerFigures(providers.map((p) => p.id));
    const everyBranch = !unitsOf(principal);
    return providers.map((provider) => {
      const own = figures.get(provider.id)!;
      return { provider, figures: everyBranch ? own : { ...own, cash: null, loansReceivable: null } };
    });
  }

  async get(principal: Principal, id: string): Promise<ProviderView> {
    assertProviderAccess(principal, id, 'Provider');
    const provider = await this.find(id);
    const [products, terms, funds] = await Promise.all([
      this.queries.providerProducts(id),
      this.terms.recent(id, 5),
      unitsOf(principal) ? Promise.resolve(null) : this.ledger.fundPosition(id),
    ]);
    return { provider, products, terms, funds };
  }

  async find(id: string): Promise<LoanProvider> {
    const provider = await this.providers.findById(id);
    if (!provider) throw new ApiError(404, 'Provider not found.');
    return provider;
  }

  /** Validates a new provider without saving it (the maker's request). */
  async draft(principal: Principal, input: ProviderDetails): Promise<LoanProvider> {
    if (isConfined(principal)) {
      throw new ApiError(403, 'Only platform staff can create providers.');
    }
    const provider = LoanProvider.create(providerDefaults(input), principal.userId);
    if (await this.providers.findClash(provider.code, provider.name)) {
      throw new ApiError(409, 'A provider with this code or name already exists.');
    }
    return provider;
  }

  create(input: ProviderDetails, actor: LendingActor): Promise<LoanProvider> {
    return this.tx.run(async () => {
      const provider = LoanProvider.create(providerDefaults(input), actor.id);
      if (await this.providers.findClash(provider.code, provider.name)) {
        throw new ApiError(409, 'A provider with this code or name already exists.');
      }
      const saved = await this.providers.save(provider);
      await this.ledger.provisionChart(saved.id);
      return saved;
    });
  }

  /**
   * A new provider with its chart of accounts and, when given, the capital it
   * starts with: one transaction, so the provider never exists without the
   * capital that was approved with it.
   */
  createFunded(
    input: ProviderDetails,
    capital: { amount: Cents; reference: string } | null,
    actor: LendingActor,
  ): Promise<LoanProvider> {
    return this.tx.run(async () => {
      const saved = await this.create(input, actor);
      if (capital) {
        await this.accounting.postCapital(
          {
            providerId: saved.id,
            amount: capital.amount,
            direction: 'INJECT',
            reference: capital.reference,
            note: 'Initial capital',
          },
          actor,
        );
      }
      return saved;
    });
  }

  /** Applies changes to a loaded provider (validation only; not saved). */
  async applyChanges(
    provider: LoanProvider,
    version: number | undefined,
    input: ProviderDetails,
    actorId: string,
  ): Promise<LoanProvider> {
    if (!provider.assertVersion(version)) {
      throw new ConcurrencyError('LoanProvider', provider.id, version ?? 0);
    }
    provider.update(providerDefaults(input), actorId);
    if (await this.providers.findClash(provider.code, provider.name, provider.id)) {
      throw new ApiError(409, 'Another provider already uses this code or name.');
    }
    return provider;
  }

  update(id: string, version: number | undefined, input: ProviderDetails, actor: LendingActor) {
    return this.tx.run(async () => {
      const provider = await this.find(id);
      await this.applyChanges(provider, version, input, actor.id);
      return this.providers.update(provider);
    });
  }

  activeProductCount(id: string): Promise<number> {
    return this.providers.activeProductCount(id);
  }

  activeTerms(providerId: string) {
    return this.terms.active(providerId);
  }

  /** Borrowers accept the new version on their next application. */
  publishTerms(providerId: string, content: string, actor: LendingActor): Promise<TermsVersionRecord> {
    return this.tx.run(async () => {
      await this.find(providerId);
      const published = await this.terms.publish(providerId, content);
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        action: 'TERMS_PUBLISHED',
        entity: 'LoanProvider',
        entityId: providerId,
        details: { version: published.version },
      });
      return published;
    });
  }
}
