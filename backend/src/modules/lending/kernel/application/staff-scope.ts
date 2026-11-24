import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  PRINCIPAL_ATTRIBUTES,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { STAFF_SCOPES, type StaffScopeRepository } from './ports/staff-scope.repository.js';

/** The principal attribute carrying a person's provider (null: platform staff). */
export const PROVIDER_ATTRIBUTE = 'providerId';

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
 * Puts each staff member's provider into their access token (and their
 * approval authority), so scope travels with the session instead of being
 * looked up on every request. Scoping: a provider's staff only see
 * maker–checker requests made for their provider.
 */
@Injectable()
export class StaffScopeAttributes implements OnModuleInit {
  constructor(
    @Inject(PRINCIPAL_ATTRIBUTES) private readonly attributes: PrincipalAttributes,
    @Inject(STAFF_SCOPES) private readonly scopes: StaffScopeRepository,
  ) {}

  onModuleInit(): void {
    this.attributes.register({
      keys: [PROVIDER_ATTRIBUTE],
      scoping: [PROVIDER_ATTRIBUTE],
      resolve: async (userId) => ({ [PROVIDER_ATTRIBUTE]: await this.scopes.providerOf(userId) }),
    });
  }
}
