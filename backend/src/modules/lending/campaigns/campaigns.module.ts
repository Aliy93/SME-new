import { Module } from '@nestjs/common';
import { BorrowersModule } from '../borrowers/borrowers.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CampaignApprovalHandlers } from './application/campaign-approval.handlers.js';
import { CAMPAIGNS } from './application/ports/campaign.repository.js';
import { SmsCampaigns } from './application/sms-campaigns.use-cases.js';
import { SmsCampaignSender } from './application/sms-campaign-sender.service.js';
import { PrismaCampaignRepository } from './infrastructure/prisma-campaign.repository.js';
import { BorrowerOffersController, CampaignsController } from './presentation/campaigns.controller.js';

/**
 * SMS campaigns: drafts with a preview of the group, started under
 * maker–checker, sent by the maintenance pass within the daily limit and the
 * sending hours; and whether each borrower accepts offers.
 */
@Module({
  imports: [BorrowersModule, NotificationsModule],
  controllers: [CampaignsController, BorrowerOffersController],
  providers: [
    { provide: CAMPAIGNS, useClass: PrismaCampaignRepository },
    SmsCampaigns,
    SmsCampaignSender,
    CampaignApprovalHandlers,
  ],
  exports: [SmsCampaigns, SmsCampaignSender],
})
export class CampaignsModule {}
