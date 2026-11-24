import { Inject, Injectable } from '@nestjs/common';
import {
  SESSION_TERMINATOR,
  type SessionTerminator,
} from '#core/application/ports/session-terminator.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { USER_REPOSITORY, type UserRepository } from '#modules/users/domain/user.repository.js';
import { isSuperUser } from '#modules/lending/domain/access/permission-codes.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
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
}

/**
 * Which lending provider a staff account works for. A scoped account only
 * ever sees that provider's data; an account without a scope is platform
 * staff. Managed by whoever manages users, as it was on SME's Users page.
 */
@Injectable()
export class StaffScopesUseCases {
  constructor(
    @Inject(STAFF_SCOPES) private readonly scopes: StaffScopeRepository,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(SESSION_TERMINATOR) private readonly sessions: SessionTerminator,
    private readonly audit: LendingAuditTrail,
  ) {}

  /** The scope of each of the given users (those without one are left out). */
  async list(userIds: readonly string[]): Promise<StaffScopeView[]> {
    const [scopes, names] = await Promise.all([this.scopes.providersOf(userIds), this.directory.providerNames()]);
    return [...scopes].map(([userId, providerId]) => ({
      userId,
      providerId,
      providerName: names.get(providerId) ?? null,
    }));
  }

  /** The scope carried in the member's own session (what every lending query is confined to). */
  async mine(principal: Principal): Promise<StaffScopeView> {
    const providerId = providerScopeOf(principal);
    return { userId: principal.userId, providerId, providerName: await this.directory.providerName(providerId) };
  }

  async get(userId: string): Promise<StaffScopeView> {
    const providerId = await this.scopes.providerOf(userId);
    return { userId, providerId, providerName: await this.directory.providerName(providerId) };
  }

  /** Sets, or with null clears, a person's provider. */
  async assign(principal: Principal, userId: string, providerId: string | null): Promise<StaffScopeView> {
    const user = await this.users.findById(userId);
    if (!user) throw new ApiError(404, 'User not found.');
    let providerName: string | null = null;
    if (providerId) {
      providerName = await this.directory.providerName(providerId);
      if (!providerName) throw new ApiError(404, 'The selected provider does not exist.', 'providerId');
      if (isSuperUser(user.permissions)) {
        throw new ApiError(400, 'A Super Admin sees every provider and cannot be limited to one.', 'providerId');
      }
    }
    const previous = await this.scopes.providerOf(userId);
    if (previous === providerId) return { userId, providerId, providerName };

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
    return { userId, providerId, providerName };
  }
}
