import { Inject, Injectable } from '@nestjs/common';
import { TRANSACTION_MANAGER, type TransactionManager } from '#core/application/ports/transaction.port.js';
import {
  SESSION_TERMINATOR,
  type SessionTerminator,
} from '#core/application/ports/session-terminator.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { assertManageable } from '#modules/users/application/staff-account.rules.js';
import { UserPermissions, userResource } from '#modules/users/application/user-resource.js';
import type { User } from '#modules/users/domain/user.entity.js';
import { USER_REPOSITORY, type UserRepository } from '#modules/users/domain/user.repository.js';
import { isSuperUser } from '#modules/lending/domain/access/permission-codes.js';
import { MAX_STAFF_UNITS, unitKey, type StaffUnit } from '#modules/lending/domain/branches.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { isConfined, providerScopeOf, unitsOf } from '#modules/lending/kernel/application/staff-scope.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  BRANCH_DIRECTORY,
  type BranchDirectory,
  type LendingBranch,
  type LendingDistrict,
} from '#modules/lending/kernel/application/ports/branch-directory.port.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import {
  STAFF_SCOPES,
  type StaffScopeRepository,
} from '#modules/lending/kernel/application/ports/staff-scope.repository.js';

export interface StaffScopeView {
  userId: string;
  providerId: string | null;
  providerName: string | null;
  /** Branches and districts; none: every branch. */
  units: Array<StaffUnit & { name: string | null }>;
}

/**
 * Which lending provider a staff account works for, and which branches and
 * districts. A scoped account only ever sees that provider's and those
 * branches' data; an account without a scope is platform staff. Managed by
 * whoever manages users, as it was on SME's Users page.
 */
@Injectable()
export class StaffScopesUseCases {
  constructor(
    @Inject(STAFF_SCOPES) private readonly scopes: StaffScopeRepository,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(SESSION_TERMINATOR) private readonly sessions: SessionTerminator,
    private readonly authz: AuthorizationService,
    private readonly audit: LendingAuditTrail,
    @Inject(BRANCH_DIRECTORY) private readonly branches: BranchDirectory,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
  ) {}

  /**
   * The scope of each of the given users the caller may read (users:read, or
   * only their branch or themselves); those without one are left out.
   */
  async list(principal: Principal, userIds: readonly string[], locale?: string): Promise<StaffScopeView[]> {
    const [providers, units, names, unitNames] = await Promise.all([
      this.scopes.providersOf(userIds),
      this.scopes.unitsOfUsers(userIds),
      this.directory.providerNames(),
      this.unitNames(locale),
    ]);
    const readable = await this.readable(principal, [...new Set([...providers.keys(), ...units.keys()])]);
    return readable.map((userId) => {
      const providerId = providers.get(userId) ?? null;
      return {
        userId,
        providerId,
        providerName: providerId ? (names.get(providerId) ?? null) : null,
        units: (units.get(userId) ?? []).map((u) => ({ ...u, name: unitNames.get(unitKey(u)) ?? null })),
      };
    });
  }

  /** The scope carried in the member's own session (what every lending query is confined to). */
  mine(principal: Principal, locale?: string): Promise<StaffScopeView> {
    return this.view(principal.userId, providerScopeOf(principal), unitsOf(principal) ?? [], locale);
  }

  async get(principal: Principal, userId: string, locale?: string): Promise<StaffScopeView> {
    await this.user(principal, userId, UserPermissions.read);
    return this.scopeOf(userId, locale);
  }

  private async scopeOf(userId: string, locale?: string): Promise<StaffScopeView> {
    const [providerId, units] = await Promise.all([this.scopes.providerOf(userId), this.scopes.unitsOf(userId)]);
    return this.view(userId, providerId, units, locale);
  }

  private async view(
    userId: string,
    providerId: string | null,
    units: readonly StaffUnit[],
    locale?: string,
  ): Promise<StaffScopeView> {
    const [providerName, names] = await Promise.all([
      this.directory.providerName(providerId),
      units.length ? this.unitNames(locale) : new Map<string, string>(),
    ]);
    return {
      userId,
      providerId,
      providerName,
      units: units.map((u) => ({ ...u, name: names.get(unitKey(u)) ?? null })),
    };
  }

  private async unitNames(locale?: string): Promise<Map<string, string>> {
    const { branches, districts } = await this.units(locale);
    return new Map([
      ...branches.map((b) => [unitKey({ kind: 'BRANCH', code: b.code }), b.name] as const),
      ...districts.map((d) => [unitKey({ kind: 'DISTRICT', code: d.code }), d.name] as const),
    ]);
  }

  /** The branches and districts to choose from. */
  /**
   * What a person may be confined to: branches, districts and providers. The
   * providers come with them because whoever manages users (users:update) may
   * confine staff to one without reading the lending catalogue itself.
   */
  async units(locale?: string): Promise<{
    branches: LendingBranch[];
    districts: LendingDistrict[];
    providers: Array<{ id: string; name: string }>;
  }> {
    const [branches, districts, names] = await Promise.all([
      this.branches.branches(locale),
      this.branches.districts(locale),
      this.directory.providerNames(),
    ]);
    const providers = [...names]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { branches, districts, providers };
  }

  /** A person the caller holds the permission for: anyone, their branch, or themselves. */
  private async user(principal: Principal, userId: string, permission: string): Promise<User> {
    const user = await this.users.findById(userId);
    if (!user) throw new ApiError(404, 'User not found.');
    this.authz.assert(principal, permission, userResource(user));
    return user;
  }

  private async readable(principal: Principal, userIds: readonly string[]): Promise<readonly string[]> {
    if (this.authz.can(principal, UserPermissions.read)) return userIds;
    const users = await Promise.all(userIds.map((id) => this.users.findById(id)));
    return users
      .filter((user) => user !== null && this.authz.can(principal, UserPermissions.read, userResource(user)))
      .map((user) => user!.id);
  }

  /** Nobody decides what others see from inside a scope of their own. */
  private assertUnconfined(principal: Principal): void {
    if (isConfined(principal)) {
      throw new ApiError(403, 'Only staff who see every provider and branch can change what others see.');
    }
  }

  /** Sets the branches and districts a person works for; none is every branch. */
  async assignUnits(principal: Principal, userId: string, chosen: readonly StaffUnit[]): Promise<StaffScopeView> {
    this.assertUnconfined(principal);
    const user = await this.user(principal, userId, UserPermissions.update);
    assertManageable(this.authz, principal, user, UserPermissions.update);

    const units = [...new Map(chosen.map((u) => [unitKey(u), u])).values()];
    if (units.length > MAX_STAFF_UNITS) {
      throw new ApiError(400, `Choose at most ${MAX_STAFF_UNITS} branches and districts.`, 'units');
    }
    if (units.length && isSuperUser(user.permissions)) {
      throw new ApiError(400, 'A Super Admin sees every branch and cannot be limited to some.', 'units');
    }
    const previous = await this.scopes.unitsOf(userId);
    const had = new Set(previous.map(unitKey));
    const names = await this.unitNames();
    // One taken off the list since may stay with the person who has it.
    const unknown = units.find((u) => !names.has(unitKey(u)) && !had.has(unitKey(u)));
    if (unknown) throw new ApiError(400, `${unknown.code} is not on the list of branches and districts.`, 'units');

    if (units.length !== previous.length || units.some((u) => !had.has(unitKey(u)))) {
      await this.tx.run(() => this.scopes.assignUnits(userId, units, principal.userId));
      // What someone may see changes now, not at their next sign-in.
      await this.sessions.terminateAllForUser(userId, 'Lending branch scope changed');
      await this.audit.record({
        actorId: principal.userId,
        actorName: principal.username,
        action: 'STAFF_SCOPE_CHANGED',
        entity: 'User',
        entityId: userId,
        details: { units: { from: previous.map(unitKey), to: units.map(unitKey) } },
      });
    }
    return this.scopeOf(userId);
  }

  /** Sets, or with null clears, a person's provider. */
  async assign(principal: Principal, userId: string, providerId: string | null): Promise<StaffScopeView> {
    this.assertUnconfined(principal);
    const user = await this.user(principal, userId, UserPermissions.update);
    assertManageable(this.authz, principal, user, UserPermissions.update);
    if (providerId) {
      if (!(await this.directory.providerName(providerId))) throw new ApiError(404, 'The selected provider does not exist.', 'providerId');
      if (isSuperUser(user.permissions)) {
        throw new ApiError(400, 'A Super Admin sees every provider and cannot be limited to one.', 'providerId');
      }
    }
    const previous = await this.scopes.providerOf(userId);
    if (previous === providerId) return this.scopeOf(userId);

    await this.scopes.assign(userId, providerId, principal.userId);
    // What someone may see changes now, not at their next sign-in.
    await this.sessions.terminateAllForUser(userId, 'Lending provider scope changed');
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'STAFF_SCOPE_CHANGED',
      entity: 'User',
      entityId: userId,
      details: { from: previous, to: providerId },
    });
    return this.scopeOf(userId);
  }
}
