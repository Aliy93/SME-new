import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  PRINCIPAL_ATTRIBUTES,
  type AccountPlacement,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import type { Principal, ResourceContext } from '#core/application/security/principal.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import type { ScopePolicy } from '#modules/authorization/application/scope-policy.js';
import { grantsUnscoped } from '#modules/authorization/domain/permission.js';
import { branchCodeOf, parseUnits, unitKey, type StaffUnit } from '#modules/lending/domain/branches.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from './lending-audit-trail.js';
import { BRANCH_DIRECTORY, type BranchDirectory } from './ports/branch-directory.port.js';
import { STAFF_SCOPES, type StaffScopeRepository } from './ports/staff-scope.repository.js';

/** The principal attribute carrying a person's provider (null: platform staff). */
export const PROVIDER_ATTRIBUTE = 'providerId';

/** The principal attribute carrying a person's branches and districts (null: every branch). */
export const UNIT_ATTRIBUTE = 'lendingUnits';

/** The branch codes those units cover, districts spelled out (null: every branch). */
export const BRANCHES_ATTRIBUTE = 'lendingBranches';

/** The slice a confined person's bank-wide reading rights are narrowed to. */
export const BRANCHES_SCOPE = 'lending-branches';

/**
 * Reading rights over the whole bank that staff confined to some branches keep
 * for those branches only: other people's accounts (and themselves).
 */
export const NARROWED_PERMISSIONS: readonly string[] = ['users:read'];

/** The branch codes a person's units cover. */
export function branchesOf(principal: Principal): string[] {
  return (principal.attributes[BRANCHES_ATTRIBUTE] ?? '').split(',').filter(Boolean);
}

/**
 * Staff confined to branches see the accounts of those branches and their own:
 * an account is placed by its branch code, so one with no branch is not theirs.
 */
export const BranchesScopePolicy: ScopePolicy = {
  scope: BRANCHES_SCOPE,
  isSatisfied: (principal: Principal, resource: ResourceContext) =>
    resource.ownerId === principal.userId ||
    branchesOf(principal).includes(String(resource.attributes?.['branchCode'] ?? '')),
  toConstraint: (principal: Principal) => [
    { ownerId: principal.userId },
    ...branchesOf(principal).map((code) => ({ branchCode: code })),
  ],
};

/**
 * What covers the whole bank, and would let a confined person step outside
 * their slice: the audit trail, other people's accounts and roles, the settings
 * of the platform, and the lists that say which branch is in which district.
 */
export const WITHHELD_PERMISSIONS: readonly string[] = [
  'audit:read',
  'compliance:read',
  'compliance:manage',
  'users:create',
  'users:update',
  'users:delete',
  'users:restore',
  'users:reset-password',
  'users:assign-roles',
  'roles:create',
  'roles:update',
  'roles:delete',
  'settings:manage',
  'reference-data:manage',
];

/**
 * Do these roles cover the whole bank (administrators, auditors)? A branch is
 * only where such a person sits: confining them to it would take away the very
 * permissions their role was given for.
 */
export function coversEveryBranch(permissions: readonly string[]): boolean {
  return WITHHELD_PERMISSIONS.some((withheld) =>
    permissions.some((held) => grantsUnscoped(held, withheld)),
  );
}

/** The units a staff member is confined to, or null for staff who see every branch. */
export function unitsOf(principal: Principal): StaffUnit[] | null {
  const text = principal.attributes[UNIT_ATTRIBUTE];
  return text ? parseUnits(text) : null;
}

/** Confined to a provider or to some branches: not staff for the whole platform. */
export function isConfined(principal: Principal): boolean {
  return providerScopeOf(principal) !== null || unitsOf(principal) !== null;
}

/**
 * Guards what is kept per provider and not per branch (accounting, settings,
 * uploaded lists): a person confined to some branches cannot see a part of it.
 */
export function assertEveryBranch(principal: Principal): void {
  if (unitsOf(principal)) {
    throw new ApiError(403, 'This covers every branch, and your account works for some of them only.');
  }
}

/** Access to what is kept for a provider as a whole, whatever the branch. */
export function assertWholeProvider(
  principal: Principal,
  providerId: string | null | undefined,
  resource = 'Record',
): void {
  assertProviderAccess(principal, providerId, resource);
  assertEveryBranch(principal);
}

/** The provider a staff member is confined to, or null for platform staff. */
export function providerScopeOf(principal: Principal): string | null {
  return principal.attributes[PROVIDER_ATTRIBUTE] ?? null;
}

/**
 * Throws 404 when a provider-scoped person reaches for another provider's
 * record (404, not 403: the record's existence is not disclosed).
 */
export function assertProviderAccess(
  principal: Principal,
  providerId: string | null | undefined,
  resource = 'Record',
): void {
  const scope = providerScopeOf(principal);
  if (scope && providerId !== scope) throw new ApiError(404, `${resource} not found.`);
}

/** Prisma-free filter value: the provider to confine a query to, if any. */
export function providerFilter(principal: Principal, requested?: string | null): string | undefined {
  return providerScopeOf(principal) ?? requested ?? undefined;
}

/**
 * Puts each staff member's provider and units into their access token (and
 * their approval authority), so scope travels with the session instead of
 * being looked up on every request. Scoping: confined staff only see
 * maker–checker requests made for their provider and their branches.
 */
@Injectable()
export class StaffScopeAttributes implements OnModuleInit {
  constructor(
    @Inject(PRINCIPAL_ATTRIBUTES) private readonly attributes: PrincipalAttributes,
    @Inject(STAFF_SCOPES) private readonly scopes: StaffScopeRepository,
    @Inject(BRANCH_DIRECTORY) private readonly directory: BranchDirectory,
    private readonly authz: AuthorizationService,
    private readonly audit: LendingAuditTrail,
  ) {}

  onModuleInit(): void {
    this.authz.registerPolicy(BranchesScopePolicy);
    this.attributes.register({
      keys: [PROVIDER_ATTRIBUTE, UNIT_ATTRIBUTE, BRANCHES_ATTRIBUTE],
      scoping: [PROVIDER_ATTRIBUTE, UNIT_ATTRIBUTE],
      withholds: WITHHELD_PERMISSIONS,
      narrows: { key: UNIT_ATTRIBUTE, scope: BRANCHES_SCOPE, permissions: NARROWED_PERMISSIONS },
      placed: (placement) => this.placed(placement),
      resolve: async (userId) => {
        const [provider, units] = await Promise.all([
          this.scopes.providerOf(userId),
          this.scopes.unitsOf(userId),
        ]);
        return {
          [PROVIDER_ATTRIBUTE]: provider,
          [UNIT_ATTRIBUTE]: units.map(unitKey).join(',') || null,
          [BRANCHES_ATTRIBUTE]: units.length ? (await this.branchCodes(units)).join(',') : null,
        };
      },
    });
  }

  /**
   * An account given a branch works for that branch, until Lending staff says
   * otherwise: nobody sees every branch for want of a second step. One moved to
   * another branch takes the limit along; one that Lending staff gave other
   * branches, a district or every branch keeps them.
   */
  private async placed({ userId, branchCode, previousBranchCode, permissions, actor }: AccountPlacement): Promise<void> {
    const code = branchCodeOf(branchCode);
    if (!code) return;
    const left = branchCodeOf(previousBranchCode);
    const units = (await this.scopes.unitsOf(userId)).map(unitKey);
    const unit: StaffUnit = { kind: 'BRANCH', code };
    const joins = left === null && units.length === 0 && !coversEveryBranch(permissions);
    const moves = left !== null && units.join() === unitKey({ kind: 'BRANCH', code: left });
    if (!joins && !moves) return;

    await this.scopes.assignUnits(userId, [unit], actor.userId);
    this.audit.recordOnCommit({
      actorId: actor.userId,
      actorName: actor.username,
      actorType: 'ADMIN',
      action: 'STAFF_SCOPE_CHANGED',
      entity: 'User',
      entityId: userId,
      details: { units: { from: units, to: [unitKey(unit)] } },
    });
  }

  /** The branches of these units: a district stands for every branch in it. */
  private async branchCodes(units: readonly StaffUnit[]): Promise<string[]> {
    const branches = await this.directory.branches();
    const codes = new Set<string>();
    for (const unit of units) {
      if (unit.kind === 'BRANCH') codes.add(unit.code);
      else for (const b of branches) if (b.district === unit.code) codes.add(b.code);
    }
    return [...codes].sort();
  }
}
