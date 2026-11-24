import { Module } from '@nestjs/common';
import { UsersModule } from '#modules/users/users.module.js';
import { StaffScopesUseCases } from './application/staff-scopes.use-cases.js';
import { StaffScopesController } from './presentation/staff-scopes.controller.js';

/** Which lending provider each staff account works for. */
@Module({
  imports: [UsersModule],
  controllers: [StaffScopesController],
  providers: [StaffScopesUseCases],
})
export class StaffModule {}
