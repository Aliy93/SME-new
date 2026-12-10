import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { ConcurrencyError, ForbiddenError } from '#core/domain/errors/app-error.js';
import { compareCodeUnits } from '#core/domain/strings.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { signInPhone } from '../domain/sign-in.js';
import type { User } from '../domain/user.entity.js';
import { USER_REPOSITORY, type UserRepository } from '../domain/user.repository.js';
import { phoneTaken } from './create-user.use-case.js';
import { DeleteUserUseCase } from './delete-user.use-case.js';
import { assertRestrictable, assertUpdatable, isSuperUser, sameRoles } from './staff-account.rules.js';
import { UpdateUserUseCase, type UpdateUserInput } from './update-user.use-case.js';
import { assertOpenBranch, USER_BRANCHES, type UserBranches } from './user-branches.port.js';
import { UserPermissions, userResource } from './user-resource.js';

/** Reviewer's view of a user (no credentials, no MFA secrets). */
export const userView = (u: User) => ({
  username: u.username,
  fullName: u.fullName,
  email: u.email,
  phoneNumber: u.phoneNumber,
  branchCode: u.branchCode,
  status: u.status,
  roles: [...u.roleCodes].sort(compareCodeUnits),
});

type UpdatePayload = Omit<UpdateUserInput, 'principal'>;

/**
 * Maker–checker handlers for user administration. Credentials never go
 * through approvals (a stored request must not contain a password), so user
 * creation and password resets are intentionally not approval actions.
 */
@Injectable()
export class UserApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly authz: AuthorizationService,
    private readonly updateUser: UpdateUserUseCase,
    private readonly deleteUser: DeleteUserUseCase,
    @Optional() @Inject(USER_BRANCHES) private readonly branches?: UserBranches,
  ) {}

  onModuleInit(): void {
    const update: ApprovalHandler<UpdatePayload> = {
      action: 'users.update',
      resourceType: 'User',
      checkerPermissions: [UserPermissions.update],
      describe: async (p, maker) => {
        const user = await this.users.getById(p.id);
        this.authz.assert(maker, UserPermissions.update, userResource(user));
        const phone =
          p.phoneNumber === undefined ? undefined : (signInPhone(p.phoneNumber) ?? p.phoneNumber);
        assertUpdatable(this.authz, maker, user, { ...p, phoneNumber: phone }, UserPermissions.update);
        // Roles they may not give are refused now too, not when a checker approves.
        if (p.roles) await this.updateUser.assertRoles(maker, user, p.roles);
        if (!user.assertVersion(p.version)) throw new ConcurrencyError('User', user.id, p.version);
        const before = userView(user);
        // A number that signs someone else in is refused now, not only when approved.
        if (phone !== undefined && phone !== user.username) {
          const holder = await this.users.signInNameHolder(phone);
          if (holder && holder.id !== user.id) throw phoneTaken(holder.deleted);
        }
        // So is a branch that is not on the list, or closed.
        if (p.branchCode !== undefined && p.branchCode !== user.branchCode)
          await assertOpenBranch(this.branches, p.branchCode);
        const after = {
          ...before,
          ...Object.fromEntries(
            Object.entries({
              // The number is the sign-in name: a new one is a new username.
              username: phone,
              fullName: p.fullName,
              email: p.email?.toLowerCase(),
              phoneNumber: phone,
              branchCode: p.branchCode,
              status: p.status,
              roles: p.roles ? [...p.roles].sort(compareCodeUnits) : undefined,
            }).filter(([, v]) => v !== undefined),
          ),
        };
        return { resourceId: user.id, summary: `Update user ${user.fullName} (${user.username})`, before, after };
      },
      execute: async (p, maker, context) => {
        // An administrator may give roles they do not hold: the one who gets them is no check on that.
        if (context?.checker.id === p.id && p.roles && !isSuperUser(maker)) {
          const user = await this.users.getById(p.id);
          if (!sameRoles(p.roles, user.roleCodes))
            throw new ForbiddenError('You cannot approve a change of your own roles.');
        }
        return userView(await this.updateUser.execute({ principal: maker, ...p }));
      },
    };

    const remove: ApprovalHandler<{ id: string; version?: number }> = {
      action: 'users.delete',
      resourceType: 'User',
      checkerPermissions: [UserPermissions.delete],
      describe: async (p, maker) => {
        const user = await this.users.getById(p.id);
        this.authz.assert(maker, UserPermissions.delete, userResource(user));
        assertRestrictable(this.authz, maker, user, UserPermissions.delete);
        if (!user.assertVersion(p.version)) {
          throw new ConcurrencyError('User', user.id, p.version ?? -1);
        }
        const before = userView(user);
        user.softDelete(maker.userId); // validates (e.g. not yourself)
        return {
          resourceId: user.id,
          summary: `Delete user ${before.fullName} (${before.username})`,
          before,
          after: null,
        };
      },
      execute: async (p, maker) =>
        userView(await this.deleteUser.execute({ principal: maker, ...p })),
    };

    this.gate.register(update);
    this.gate.register(remove);
  }
}
