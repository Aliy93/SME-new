import { Global, Inject, Module, type Provider } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { ReferenceDataModule } from '#modules/reference-data/reference-data.module.js';
import { UsersModule } from '#modules/users/users.module.js';
import { configureBusinessCalendar } from '../domain/business-date.js';
import { LendingAuditTrail } from './application/lending-audit-trail.js';
import { LendingEnvironment } from './application/lending-environment.js';
import { LendingSettings } from './application/lending-settings.js';
import { BORROWER_FILES } from './application/ports/borrower-files.port.js';
import { BRANCH_DIRECTORY } from './application/ports/branch-directory.port.js';
import { BORROWER_SESSIONS } from './application/ports/borrower-sessions.port.js';
import { DAILY_CLAIMS } from './application/ports/daily-claims.port.js';
import { DOCUMENT_NUMBERS } from './application/ports/document-numbers.port.js';
import { LENDING_CORE_BANKING } from './application/ports/lending-core-banking.port.js';
import { LENDING_DIRECTORY } from './application/ports/lending-directory.port.js';
import { LENDING_LOCKS } from './application/ports/lending-locks.port.js';
import { LENDING_RATE_LIMITS } from './application/ports/lending-rate-limits.port.js';
import { PAYMENT_GATEWAY } from './application/ports/payment-gateway.port.js';
import { SECRET_COMPARER } from './application/ports/secret-comparer.port.js';
import { SPREADSHEET_READER } from './application/ports/spreadsheet-reader.port.js';
import { STAFF_SCOPES } from './application/ports/staff-scope.repository.js';
import { SUPER_APP } from './application/ports/super-app.port.js';
import { StaffNames } from './application/staff-names.js';
import { StaffAccess } from './application/staff-access.js';
import { StaffScopeAttributes } from './application/staff-scope.js';
import { DiskBorrowerFiles } from './infrastructure/disk-borrower-files.js';
import { HttpLendingCoreBankingAdapter } from './infrastructure/http-lending-core-banking.adapter.js';
import { HttpPaymentGatewayAdapter } from './infrastructure/http-payment-gateway.adapter.js';
import { HttpSuperAppAdapter } from './infrastructure/http-super-app.adapter.js';
import { SqlServerDailyClaims } from './infrastructure/sqlserver-daily-claims.js';
import { KvBorrowerSessions } from './infrastructure/kv-borrower-sessions.js';
import { KvLendingRateLimits } from './infrastructure/kv-lending-rate-limits.js';
import { PrismaLendingDirectory } from './infrastructure/prisma-lending-directory.js';
import { PrismaStaffScopeRepository } from './infrastructure/prisma-staff-scope.repository.js';
import { ReferenceBranchDirectory } from './infrastructure/reference-branch.directory.js';
import { SimulatedLendingCoreBankingAdapter } from './infrastructure/simulated-lending-core-banking.adapter.js';
import { SqlServerDocumentNumbers } from './infrastructure/sqlserver-document-numbers.js';
import { SqlServerLendingLocks } from './infrastructure/sqlserver-lending-locks.js';
import { TimingSafeSecretComparer } from './infrastructure/timing-safe-secret.comparer.js';
import { XlsxSpreadsheetReader } from './infrastructure/xlsx-spreadsheet.reader.js';

const ports: Provider[] = [
  { provide: LENDING_LOCKS, useClass: SqlServerLendingLocks },
  { provide: DOCUMENT_NUMBERS, useClass: SqlServerDocumentNumbers },
  HttpLendingCoreBankingAdapter,
  SimulatedLendingCoreBankingAdapter,
  {
    provide: LENDING_CORE_BANKING,
    inject: [APP_CONFIG, HttpLendingCoreBankingAdapter, SimulatedLendingCoreBankingAdapter],
    useFactory: (
      config: AppConfig,
      http: HttpLendingCoreBankingAdapter,
      simulated: SimulatedLendingCoreBankingAdapter,
    ) => (config.lending.dev.simulateCoreBanking ? simulated : http),
  },
  { provide: PAYMENT_GATEWAY, useClass: HttpPaymentGatewayAdapter },
  { provide: SUPER_APP, useClass: HttpSuperAppAdapter },
  { provide: BORROWER_FILES, useClass: DiskBorrowerFiles },
  { provide: BORROWER_SESSIONS, useClass: KvBorrowerSessions },
  { provide: LENDING_RATE_LIMITS, useClass: KvLendingRateLimits },
  { provide: SPREADSHEET_READER, useClass: XlsxSpreadsheetReader },
  { provide: SECRET_COMPARER, useClass: TimingSafeSecretComparer },
  { provide: STAFF_SCOPES, useClass: PrismaStaffScopeRepository },
  { provide: LENDING_DIRECTORY, useClass: PrismaLendingDirectory },
  { provide: BRANCH_DIRECTORY, useClass: ReferenceBranchDirectory },
  { provide: DAILY_CLAIMS, useClass: SqlServerDailyClaims },
];

const exported = [
  LENDING_LOCKS,
  DOCUMENT_NUMBERS,
  LENDING_CORE_BANKING,
  PAYMENT_GATEWAY,
  SUPER_APP,
  BORROWER_FILES,
  BORROWER_SESSIONS,
  LENDING_RATE_LIMITS,
  SPREADSHEET_READER,
  SECRET_COMPARER,
  STAFF_SCOPES,
  LENDING_DIRECTORY,
  BRANCH_DIRECTORY,
  DAILY_CLAIMS,
  StaffAccess,
  LendingAuditTrail,
  LendingSettings,
  LendingEnvironment,
  StaffNames,
];

/**
 * The lending kernel: the ports every lending feature depends on (locks,
 * numbering, core banking, payment gateway, super app, SMS, borrower files and
 * sessions, rate limits, spreadsheets, staff scope), their adapters, the
 * lending settings and audit trail. Global within the application so feature
 * modules inject ports without importing adapters.
 */
@Global()
@Module({
  imports: [UsersModule, ReferenceDataModule],
  providers: [
    ...ports,
    LendingAuditTrail,
    LendingSettings,
    LendingEnvironment,
    StaffNames,
    StaffAccess,
    StaffScopeAttributes,
  ],
  exports: exported,
})
export class LendingKernelModule {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    configureBusinessCalendar(config.lending.calendar);
  }
}
