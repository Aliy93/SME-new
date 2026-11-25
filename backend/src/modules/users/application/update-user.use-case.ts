import { Inject, Injectable } from '@nestjs/common';
import {
  SESSION_TERMINATOR,
  type SessionTerminator,
} from '#core/application/ports/session-terminator.port.js';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import type { UseCase } from '#core/application/use-case.js';
import {
  ConcurrencyError,
  ConflictError,
  ForbiddenError,
  ValidationError,
} from '#core/domain/errors/app-error.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { grantsUnscoped } from '#modules/authorization/domain/permission.js';
import type { User, UserStatus } from '../domain/user.entity.js';
import { USER_REPOSITORY, type UserRepository } from '../domain/user.repository.js';
import {
  assertManageable,
  assertRestrictable,
  onlyTakesAccessAway,
  sameRoles,
} from './staff-account.rules.js';
import { UserPermissions, userResource } from './user-resource.js';

export interface UpdateUserInput {
  principal: Principal;
  id: string;
  /** Version the client last read — required for optimistic concurrency. */
  version: number;
  fullName?: string;
  email?: string;
  phoneNumber?: string | null;
  branchCode?: string | null;
  status?: UserStatus;
  roles?: string[];
}

@Injectable()
export class UpdateUserUseCase implements UseCase<UpdateUserInput, User> {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    @Inject(SESSION_TERMINATOR) private readonly sessions: SessionTerminator,
    private readonly authz: AuthorizationService,
  ) {}

  /**
   * True when the request only locks or disables the account: containment is
   * never held for approval. The use case applies the same test to what it lets through.
   */
  async onlyTakesAccessAway(input: UpdateUserInput): Promise<boolean> {
    const user = await this.users.getById(input.id);
    this.authz.assert(input.principal, UserPermissions.update, userResource(user));
    return onlyTakesAccessAway(user, input);
  }

  async execute(input: UpdateUserInput): Promise<User> {
    const { principal } = input;
    const { updated, signOut } = await this.tx.run(async () => {
      const user = await this.users.getById(input.id);
      this.authz.assert(principal, UserPermissions.update, userResource(user));
      const assertAllowed = onlyTakesAccessAway(user, input) ? assertRestrictable : assertManageable;
      assertAllowed(this.authz, principal, user, UserPermissions.update);
      let signOut: string | null = null;
      if (!user.assertVersion(input.version))
        throw new ConcurrencyError('User', user.id, input.version);

      if (input.email && input.email.toLowerCase() !== user.email) {
        const other = await this.users.findByEmail(input.email);
        if (other && other.id !== user.id)
          throw new ConflictError('The email is already registered.', { field: 'email' });
      }

      // The branch is part of what the account may see (users:…:branch).
      if (input.branchCode !== undefined && input.branchCode !== user.branchCode) signOut = 'branch_changed';

      user.updateProfile(
        {
          fullName: input.fullName,
          email: input.email,
          phoneNumber: input.phoneNumber,
          branchCode: input.branchCode,
        },
        principal.userId,
      );

      if (input.roles) {
        const roles = await this.users.findRoles(input.roles);
        const missing = input.roles.filter((code) => !roles.some((r) => r.code === code));
        if (missing.length)
          throw new ValidationError([
            { field: 'roles', message: `Unknown roles: ${missing.join(', ')}` },
          ]);
        const escalation = roles
          .flatMap((r) => r.permissions)
          .some(
            (perm) =>
              !principal.permissions.some((held) => grantsUnscoped(held, perm) || held === perm),
          );
        if (escalation) {
          this.authz.recordDenial(principal, `assign:${input.roles.join(',')}`, userResource(user));
          throw new ForbiddenError('You cannot assign roles with permissions you do not hold.');
        }
        if (!sameRoles(input.roles, user.roleCodes)) signOut = 'role_changed';
        user.assignRoles(input.roles, principal.userId);
      }

      if (input.status && input.status !== user.status) {
        user.changeStatus(input.status, principal.userId);
        if (input.status !== 'ACTIVE') signOut = `status:${input.status}`;
      }

      // Re-check scope after the change (e.g. moving a user out of your branch).
      this.authz.assert(principal, UserPermissions.update, userResource(user));
      return { updated: await this.users.update(user), signOut };
    });

    // Permissions travel in the access token: the account signs in again with its new rights.
    if (signOut) await this.sessions.terminateAllForUser(updated.id, signOut);
    return updated;
  }
}
