import { Module } from '@nestjs/common';
import { REPORT_QUERIES } from './application/ports/report-queries.port.js';
import { ReportsUseCases } from './application/reports.use-cases.js';
import { PrismaReportQueries } from './infrastructure/prisma-report.queries.js';
import { ReportsController } from './presentation/reports.controller.js';

/**
 * Management, regulatory and accounting reports over the loans' stored
 * balances and the ledger (JSON and audited CSV), and the console dashboard.
 */
@Module({
  controllers: [ReportsController],
  providers: [{ provide: REPORT_QUERIES, useClass: PrismaReportQueries }, ReportsUseCases],
})
export class ReportsModule {}
