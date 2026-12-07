import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { formatDay, today } from '#modules/lending/domain/business-date.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import { long, oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { daysToSend, describeAudience, smsParts } from '../domain/campaign.js';
import { CAMPAIGNS, type CampaignRepository } from './ports/campaign.repository.js';
import { SmsCampaigns } from './sms-campaigns.use-cases.js';

export const CAMPAIGN_START_ACTION = 'lending.campaigns.start';
export const CAMPAIGN_RESOURCE = 'SmsCampaign';

export interface CampaignStartPayload {
  campaignId: string;
  version: number;
}

/** A campaign is started by a second person; there is no direct path. */
@Injectable()
export class CampaignApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    @Inject(CAMPAIGNS) private readonly repository: CampaignRepository,
    private readonly campaigns: SmsCampaigns,
    private readonly settings: LendingSettings,
  ) {}

  onModuleInit(): void {
    const start: ApprovalHandler<CampaignStartPayload> = {
      action: CAMPAIGN_START_ACTION,
      resourceType: CAMPAIGN_RESOURCE,
      checkerPermissions: lendingCheckers('notifications.campaigns'),
      mandatory: true,
      scope: async (p) => ({ providerId: (await this.repository.find(p.campaignId))?.providerId ?? null }),
      describe: async (p, maker) => {
        const campaign = await this.campaigns.find(maker, p.campaignId);
        const count = await this.campaigns.checkStart(campaign);
        return {
          resourceId: campaign.id,
          summary: `Send “${campaign.name}” to ${count.recipients} borrowers${campaign.providerName ? ` — ${campaign.providerName}` : ''}`,
          before: null,
          after: {
            name: campaign.name,
            purpose: campaign.purpose,
            audience: campaign.audience,
            bodyEn: campaign.bodyEn,
            bodyAm: campaign.bodyAm,
            recipients: count.recipients,
          },
        };
      },
      execute: (p, maker, context) =>
        this.campaigns.start(p.campaignId, p.version, maker.username, applyingActor(maker, context)),
      present: async (p) => {
        const [campaign, limit, from, to, language] = await Promise.all([
          this.repository.find(p.campaignId),
          this.settings.campaignDailyLimit(),
          this.settings.campaignFromHour(),
          this.settings.campaignToHour(),
          this.settings.smsLanguage(),
        ]);
        if (!campaign) {
          return { sentence: 'The campaign is gone.', impact: [], rows: [], comparedWith: null, drifted: true, subject: null, reason: null };
        }
        const count = await this.repository.count({ ...campaign, today: today() });
        const days = daysToSend(count.recipients, limit);
        const parts = smsParts(language === 'am' ? campaign.bodyAm : campaign.bodyEn).parts;
        return {
          sentence: `Approving will send an SMS to ${count.recipients} borrowers.`,
          impact: [
            `The group is fixed when you approve; each person gets the message once (${parts} SMS part${parts === 1 ? '' : 's'} each).`,
            `At most ${limit} messages a day, between ${from}:00 and ${to}:00: about ${days} day${days === 1 ? '' : 's'}.`,
            campaign.purpose === 'OFFER'
              ? `An offer: ${count.optedOut} borrowers who asked for none are left out, and nobody seriously overdue or with a written-off loan gets it.`
              : 'Service information: it also goes to borrowers who asked for no offers. Reject it if it advertises something.',
          ],
          rows: [
            oneOff('Name', text(campaign.name)),
            oneOff('Lender', text(campaign.providerName, { empty: 'The whole platform' })),
            oneOff('To', text(describeAudience(campaign.audience))),
            oneOff('Kind', text(campaign.purpose === 'OFFER' ? 'Offer' : 'Service information')),
            oneOff('Starts on', text(formatDay(campaign.startDay))),
            oneOff('English message', long(campaign.bodyEn)),
            oneOff('Amharic message', long(campaign.bodyAm)),
          ],
          comparedWith: null,
          // Changed after it was sent for approval: approving is refused.
          drifted: campaign.version !== p.version || campaign.status !== 'DRAFT',
          subject: { label: 'Campaign', name: campaign.name, href: `/admin/notifications?tab=campaigns&campaign=${campaign.id}` },
          reason: null,
        };
      },
    };
    this.gate.register(start as unknown as ApprovalHandler);
  }
}
