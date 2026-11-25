import { Inject, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { JOB_SCHEDULER, type JobScheduler } from '#core/application/ports/job-scheduler.port.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import { BorrowersModule } from '../borrowers/borrowers.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { OriginationModule } from '../origination/origination.module.js';
import { ServicingModule } from '../servicing/servicing.module.js';
import { LendingMaintenance } from './application/lending-maintenance.service.js';
import { OperationsController } from './presentation/operations.controller.js';

/**
 * Lending operations: the maintenance pass on AppCore's job scheduler (one
 * instance at a time; LENDING_MAINTENANCE_JOB=false hands it to the cron
 * endpoint or the CLI worker), the gateway callback, and manual accruals.
 */
@Module({
  imports: [BorrowersModule, CampaignsModule, OriginationModule, ServicingModule],
  controllers: [OperationsController],
  providers: [LendingMaintenance],
  exports: [LendingMaintenance],
})
export class OperationsModule implements OnModuleInit {
  private readonly logger = new Logger('LendingOperations');

  constructor(
    @Inject(JOB_SCHEDULER) private readonly scheduler: JobScheduler,
    private readonly environment: LendingEnvironment,
    private readonly maintenance: LendingMaintenance,
  ) {}

  onModuleInit(): void {
    const { inProcess, intervalSeconds } = this.environment.maintenance;
    if (!inProcess) {
      this.logger.log('Lending maintenance runs outside this process (cron endpoint or CLI worker)');
      return;
    }
    this.scheduler.register({
      name: 'lending-maintenance',
      everyMs: intervalSeconds * 1000,
      initialDelayMs: 30_000,
      run: () => this.maintenance.run(),
    });
  }
}
