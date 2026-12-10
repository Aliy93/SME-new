import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  PASSWORD_HASHER,
  type PasswordHasher,
} from '#core/application/ports/password-hasher.port.js';
import {
  PRINCIPAL_ATTRIBUTES,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import type { UseCase } from '#core/application/use-case.js';
import { ConflictError, ForbiddenError, ValidationError } from '#core/domain/errors/app-error.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { covers, grantsUnscoped } from '#modules/authorization/domain/permission.js';
import { SIGN_IN_PHONE_MESSAGE, signInPhone } from '../domain/sign-in.js';
import { User } from '../domain/user.entity.js';
import { USER_REPOSITORY, type UserRepository } from '../domain/user.repository.js';
import { PasswordPolicyService } from './password-policy.service.js';
import { ASSIGN_ROLES } from './staff-account.rules.js';
import { assertOpenBranch, USER_BRANCHES, type UserBranches } from './user-branches.port.js';

/** A mobile number signs in to one account only, a deleted one included (it can be restored). */
export function phoneTaken(deleted: boolean): ConflictError {
  return new ConflictError(
    deleted
      ? 'This mobile number belongs to a deleted account: restore that account instead.'
      : 'This mobile number already signs in to another account.',
    { field: 'phoneNumber' },
  );
}
import { UserPermissions, userResource } from './user-resource.js';

export interface CreateUserInput {
  principal: Principal;
  /** The mobile number: the account signs in with it. */
  phoneNumber: string;
  email: string;
  fullName: string;
  password: string;
  branchCode?: string | null;
  roles: string[];
}

/**
 * Creates a user with roles in ONE transaction (user row + role links).
 * Guards against privilege escalation: a caller can only assign roles whose
 * permissions they themselves hold. Staff sign in with their mobile number,
 * so it is required and becomes the username.
 */
@Injectable()
export class CreateUserUseCase implements UseCase<CreateUserInput, User> {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly authz: AuthorizationService,
    private readonly passwords: PasswordPolicyService,
    @Optional() @Inject(USER_BRANCHES) private readonly branches?: UserBranches,
    @Optional() @Inject(PRINCIPAL_ATTRIBUTES) private readonly attributes?: PrincipalAttributes,
  ) {}

  async execute(input: CreateUserInput): Promise<User> {
    const { principal } = input;
    const phone = signInPhone(input.phoneNumber);
    if (!phone)
      throw new ValidationError([{ field: 'phoneNumber', message: SIGN_IN_PHONE_MESSAGE }]);
    await assertOpenBranch(this.branches, input.branchCode);
    await this.passwords.assertAcceptable(input.password, 'password', {
      username: phone,
      email: input.email,
      fullName: input.fullName,
    });
    const passwordHash = await this.hasher.hash(input.password);

    return this.tx.run(async () => {
      const [byPhone, byEmail] = await Promise.all([
        this.users.signInNameHolder(phone),
        this.users.findByEmail(input.email),
      ]);
      if (byPhone) throw phoneTaken(byPhone.deleted);
      if (byEmail) throw new ConflictError('The email is already registered.', { field: 'email' });

      const roles = await this.users.findRoles(input.roles);
      const missing = input.roles.filter((code) => !roles.some((r) => r.code === code));
      if (missing.length)
        throw new ValidationError([
          { field: 'roles', message: `Unknown roles: ${missing.join(', ')}` },
        ]);

      const escalation = roles
        .flatMap((r) => r.permissions)
        .filter((perm) => !principal.permissions.some((held) => covers(held, perm)));
      if (escalation.length) {
        this.authz.recordDenial(principal, `assign:${escalation.join(',')}`);
        // Creating an account needs no approval; changing its roles does.
        const later =
          !escalation.includes('*') &&
          principal.permissions.some((held) => grantsUnscoped(held, ASSIGN_ROLES));
        throw new ForbiddenError(
          later
            ? 'You cannot create an account with permissions you do not hold. Give it the role User, then change its roles: a second person approves that.'
            : 'You cannot assign roles with permissions you do not hold.',
        );
      }

      const user = User.create(
        {
          username: phone,
          email: input.email,
          fullName: input.fullName,
          phoneNumber: phone,
          passwordHash,
          branchCode: input.branchCode,
          roleCodes: input.roles,
          // An administrator chose this password: the user replaces it at first sign-in.
          passwordMustChange: this.passwords.policy.password.changeOnFirstLogin,
        },
        principal.userId,
      );
      // Branch-scoped creators may only create users in their own branch.
      this.authz.assert(principal, UserPermissions.create, userResource(user));
      const saved = await this.users.save(user);
      // Features that confine staff to branches confine the account to this one.
      if (saved.branchCode) {
        await this.attributes?.placed?.({
          userId: saved.id,
          branchCode: saved.branchCode,
          previousBranchCode: null,
          permissions: roles.flatMap((r) => r.permissions),
          actor: principal,
        });
      }
      return saved;
    });
  }
}
