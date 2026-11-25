import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  PRINCIPAL_ATTRIBUTES,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { parseUnits, unitKey, type StaffUnit } from '#modules/lending/domain/branches.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { STAFF_SCOPES, type StaffScopeRepository } from './ports/staff-scope.repository.js';

/** The principal attribute carrying a person's provider (null: platform staff). */
export const PROVIDER_ATTRIBUTE = 'providerId';

/** The principal attribute carrying a person's branches and districts (null: every branch). */
export const UNIT_ATTRIBUTE = 'lendingUnits';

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
  'roles:create',
  'roles:update',
  'roles:delete',
  'settings:manage',
  'reference-data:manage',
];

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
  ) {}

  onModuleInit(): void {
    this.attributes.register({
      keys: [PROVIDER_ATTRIBUTE, UNIT_ATTRIBUTE],
      scoping: [PROVIDER_ATTRIBUTE, UNIT_ATTRIBUTE],
      withholds: WITHHELD_PERMISSIONS,
      resolve: async (userId) => {
        const [provider, units] = await Promise.all([
          this.scopes.providerOf(userId),
          this.scopes.unitsOf(userId),
        ]);
        return {
          [PROVIDER_ATTRIBUTE]: provider,
          [UNIT_ATTRIBUTE]: units.map(unitKey).join(',') || null,
        };
      },
    });
  }
}
