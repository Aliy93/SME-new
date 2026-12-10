import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  PRINCIPAL_ATTRIBUTES,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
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
import { ConcurrencyError, ConflictError, ValidationError } from '#core/domain/errors/app-error.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { SIGN_IN_PHONE_MESSAGE, signInPhone } from '../domain/sign-in.js';
import type { User, UserStatus } from '../domain/user.entity.js';
import { USER_REPOSITORY, type UserRepository } from '../domain/user.repository.js';
import { phoneTaken } from './create-user.use-case.js';
import {
  assertAssignable,
  assertUpdatable,
  onlyTakesAccessAway,
  sameRoles,
} from './staff-account.rules.js';
import { assertOpenBranch, USER_BRANCHES, type UserBranches } from './user-branches.port.js';
import { UserPermissions, userResource } from './user-resource.js';

export interface UpdateUserInput {
  principal: Principal;
  id: string;
  /** Version the client last read — required for optimistic concurrency. */
  version: number;
  fullName?: string;
  email?: string;
  /** The mobile number the account signs in with (any written form). */
  phoneNumber?: string;
  branchCode?: string | null;
  status?: UserStatus;
  roles?: string[];
}

/** The input with the mobile number in its stored form (refused when it is not a mobile number). */
function withStoredPhone<T extends { phoneNumber?: string }>(input: T): T {
  if (input.phoneNumber === undefined) return input;
  const phone = signInPhone(input.phoneNumber);
  if (!phone) throw new ValidationError([{ field: 'phoneNumber', message: SIGN_IN_PHONE_MESSAGE }]);
  return { ...input, phoneNumber: phone };
}

@Injectable()
export class UpdateUserUseCase implements UseCase<UpdateUserInput, User> {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    @Inject(SESSION_TERMINATOR) private readonly sessions: SessionTerminator,
    private readonly authz: AuthorizationService,
    @Optional() @Inject(USER_BRANCHES) private readonly branches?: UserBranches,
    @Optional() @Inject(PRINCIPAL_ATTRIBUTES) private readonly attributes?: PrincipalAttributes,
  ) {}

  /**
   * True when the request only locks or disables the account: containment is
   * never held for approval. The use case applies the same test to what it lets through.
   */
  async onlyTakesAccessAway(input: UpdateUserInput): Promise<boolean> {
    const user = await this.users.getById(input.id);
    this.authz.assert(input.principal, UserPermissions.update, userResource(user));
    return onlyTakesAccessAway(user, withStoredPhone(input));
  }

  /** The roles exist, and the principal may give them to this account. */
  async assertRoles(principal: Principal, user: User, codes: readonly string[]): Promise<void> {
    const roles = await this.users.findRoles([...codes]);
    const missing = codes.filter((code) => !roles.some((r) => r.code === code));
    if (missing.length)
      throw new ValidationError([
        { field: 'roles', message: `Unknown roles: ${missing.join(', ')}` },
      ]);
    assertAssignable(this.authz, principal, user, roles);
  }

  async execute(raw: UpdateUserInput): Promise<User> {
    const input = withStoredPhone(raw);
    const { principal } = input;
    const { updated, signOut } = await this.tx.run(async () => {
      const user = await this.users.getById(input.id);
      this.authz.assert(principal, UserPermissions.update, userResource(user));
      assertUpdatable(this.authz, principal, user, input, UserPermissions.update);
      let signOut: string | null = null;
      const previousBranchCode = user.branchCode;
      if (!user.assertVersion(input.version))
        throw new ConcurrencyError('User', user.id, input.version);

      if (input.email && input.email.toLowerCase() !== user.email) {
        const other = await this.users.findByEmail(input.email);
        if (other && other.id !== user.id)
          throw new ConflictError('The email is already registered.', { field: 'email' });
      }

      // The branch is part of what the account may see (users:…:branch).
      if (input.branchCode !== undefined && input.branchCode !== user.branchCode) {
        await assertOpenBranch(this.branches, input.branchCode);
        signOut = 'branch_changed';
      }

      user.updateProfile(
        { fullName: input.fullName, email: input.email, branchCode: input.branchCode },
        principal.userId,
      );

      // A new number is a new sign-in name: free, and the old sessions end.
      if (input.phoneNumber !== undefined && input.phoneNumber !== user.username) {
        const holder = await this.users.signInNameHolder(input.phoneNumber);
        if (holder && holder.id !== user.id) throw phoneTaken(holder.deleted);
        user.changeSignInPhone(input.phoneNumber, principal.userId);
        signOut = 'sign_in_phone_changed';
      }

      if (input.roles) {
        await this.assertRoles(principal, user, input.roles);
        if (!sameRoles(input.roles, user.roleCodes)) signOut = 'role_changed';
        user.assignRoles(input.roles, principal.userId);
      }

      if (input.status && input.status !== user.status) {
        user.changeStatus(input.status, principal.userId);
        if (input.status !== 'ACTIVE') signOut = `status:${input.status}`;
      }

      // Re-check scope after the change (e.g. moving a user out of your branch).
      this.authz.assert(principal, UserPermissions.update, userResource(user));
      const updated = await this.users.update(user);
      // Staff confined to the branch they leave are confined to the one they join.
      if (updated.branchCode && updated.branchCode !== previousBranchCode) {
        await this.attributes?.placed?.({
          userId: updated.id,
          branchCode: updated.branchCode,
          previousBranchCode,
          permissions: updated.permissions,
          actor: principal,
        });
      }
      return { updated, signOut };
    });

    // Permissions travel in the access token: the account signs in again with its new rights.
    if (signOut) await this.sessions.terminateAllForUser(updated.id, signOut);
    return updated;
  }
}
