import { Module } from '@nestjs/common';
import { ReferenceDataModule } from '#modules/reference-data/reference-data.module.js';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { CreateUserUseCase } from './application/create-user.use-case.js';
import { DeleteUserUseCase } from './application/delete-user.use-case.js';
import { GetCurrentUserUseCase } from './application/get-current-user.use-case.js';
import { GetUserUseCase } from './application/get-user.use-case.js';
import { PASSWORD_BREACH_CHECK } from './application/password-breach.port.js';
import { PasswordExpiryReminder } from './application/password-expiry.reminder.js';
import { PasswordPolicyService, SECURITY_POLICY } from './application/password-policy.service.js';
import { ListUsersUseCase } from './application/list-users.use-case.js';
import { RestoreUserUseCase } from './application/restore-user.use-case.js';
import { UpdateMyProfileUseCase } from './application/update-my-profile.use-case.js';
import { UpdateUserUseCase } from './application/update-user.use-case.js';
import { UserApprovalHandlers } from './application/user-approval.handlers.js';
import { USER_BRANCHES } from './application/user-branches.port.js';
import { UserOptionSource } from './application/user-option.source.js';
import {
  EndUserSessionsUseCase,
  ResetUserPasswordUseCase,
  UnlockUserUseCase,
} from './application/user-admin.use-cases.js';
import type { SecurityPolicy } from './domain/password-policy.js';
import { PASSWORD_HISTORY, USER_REPOSITORY } from './domain/user.repository.js';
import {
  PrismaPasswordHistoryRepository,
  PrismaUserRepository,
} from './infrastructure/prisma-user.repository.js';
import { RangePasswordBreachCheck } from './infrastructure/range-password-breach.check.js';
import { ReferenceUserBranches } from './infrastructure/reference-user-branches.js';
import { UsersController } from './presentation/users.controller.js';

@Module({
  imports: [ReferenceDataModule],
  controllers: [UsersController],
  providers: [
    { provide: USER_BRANCHES, useClass: ReferenceUserBranches },
    { provide: USER_REPOSITORY, useClass: PrismaUserRepository },
    { provide: PASSWORD_HISTORY, useClass: PrismaPasswordHistoryRepository },
    {
      provide: SECURITY_POLICY,
      inject: [APP_CONFIG],
      useFactory: (c: AppConfig): SecurityPolicy => c.securityPolicy,
    },
    { provide: PASSWORD_BREACH_CHECK, useClass: RangePasswordBreachCheck },
    PasswordPolicyService,
    PasswordExpiryReminder,
    GetCurrentUserUseCase,
    GetUserUseCase,
    ListUsersUseCase,
    CreateUserUseCase,
    UpdateUserUseCase,
    UpdateMyProfileUseCase,
    DeleteUserUseCase,
    RestoreUserUseCase,
    UnlockUserUseCase,
    ResetUserPasswordUseCase,
    EndUserSessionsUseCase,
    UserApprovalHandlers,
    UserOptionSource,
  ],
  exports: [USER_REPOSITORY, GetCurrentUserUseCase, PasswordPolicyService, SECURITY_POLICY],
})
export class UsersModule {}
