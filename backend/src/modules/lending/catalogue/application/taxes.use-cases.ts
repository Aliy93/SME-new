import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ConcurrencyError } from '#core/domain/errors/app-error.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import { TAX_RULES, type TaxRuleRepository } from '../domain/catalogue.repositories.js';
import { TaxRule, type TaxRuleDetails } from '../domain/tax-rule.entity.js';

/**
 * Taxes charged on new loans, on every provider. Loans already issued keep
 * the tax they were given (their terms snapshot). Changes are maker–checker.
 */
@Injectable()
export class TaxesUseCases {
  constructor(
    @Inject(TAX_RULES) private readonly taxes: TaxRuleRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
  ) {}

  list(): Promise<TaxRule[]> {
    return this.taxes.list();
  }

  active(): Promise<TaxRule[]> {
    return this.taxes.active();
  }

  async find(id: string): Promise<TaxRule> {
    const tax = await this.taxes.findById(id);
    if (!tax) throw new ApiError(404, 'Tax rule not found.');
    return tax;
  }

  /** Taxes apply to every provider, so only platform staff change them. */
  assertPlatformStaff(principal: Principal): void {
    if (providerScopeOf(principal)) {
      throw new ApiError(403, 'Taxes apply to every provider, so only platform staff can change them.');
    }
  }

  async draft(principal: Principal, details: TaxRuleDetails): Promise<TaxRule> {
    this.assertPlatformStaff(principal);
    const tax = TaxRule.create(details, principal.userId);
    if (await this.taxes.findByName(tax.name)) {
      throw new ApiError(409, 'A tax with this name already exists.', 'name');
    }
    return tax;
  }

  create(details: TaxRuleDetails, actor: LendingActor): Promise<TaxRule> {
    return this.tx.run(async () => {
      const tax = TaxRule.create(details, actor.id);
      if (await this.taxes.findByName(tax.name)) {
        throw new ApiError(409, 'A tax with this name already exists.', 'name');
      }
      return this.taxes.save(tax);
    });
  }

  async applyChanges(tax: TaxRule, version: number | undefined, details: TaxRuleDetails, actorId: string) {
    if (!tax.assertVersion(version)) throw new ConcurrencyError('TaxRule', tax.id, version ?? 0);
    tax.update(details, actorId);
    if (await this.taxes.findByName(tax.name, tax.id)) {
      throw new ApiError(409, 'Another tax already uses this name.', 'name');
    }
    return tax;
  }

  update(id: string, version: number | undefined, details: TaxRuleDetails, actor: LendingActor) {
    return this.tx.run(async () => {
      const tax = await this.find(id);
      await this.applyChanges(tax, version, details, actor.id);
      return this.taxes.update(tax);
    });
  }
}
