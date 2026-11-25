import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { SMS_GATEWAY, type SmsGateway } from '#core/application/ports/sms.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { today } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { maskPhone } from '#modules/lending/domain/format.js';
import { LendingAuditTrail, staffActor } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { assertEveryBranch, providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import {
  campaignMessage,
  campaignTextProblem,
  daysToSend,
  describeAudience,
  smsParts,
  type CampaignStatus,
  type RecipientStatus,
} from '../domain/campaign.js';
import {
  CAMPAIGNS,
  type CampaignDetails,
  type CampaignRecord,
  type CampaignRepository,
} from './ports/campaign.repository.js';

const SAMPLE = 5;

/**
 * SMS campaigns: drafted and previewed here, started only by an approved
 * request, then sent by SmsCampaignSender within the daily limit and hours.
 * Staff confined to a provider write to that provider's borrowers only.
 */
@Injectable()
export class SmsCampaigns {
  constructor(
    @Inject(CAMPAIGNS) private readonly campaigns: CampaignRepository,
    @Inject(SMS_GATEWAY) private readonly sms: SmsGateway,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
  ) {}

  /** Provider staff always write for their own provider. A group is a provider's, whatever the branch. */
  private own(principal: Principal, details: CampaignDetails): CampaignDetails {
    assertEveryBranch(principal);
    const scope = providerScopeOf(principal);
    if (scope && details.providerId && details.providerId !== scope) {
      throw new ApiError(403, 'You can only write to your own provider’s borrowers.');
    }
    return { ...details, providerId: scope ?? details.providerId };
  }

  async find(principal: Principal, id: string): Promise<CampaignRecord> {
    assertEveryBranch(principal);
    const campaign = await this.campaigns.find(id);
    const scope = providerScopeOf(principal);
    if (!campaign || (scope && campaign.providerId !== scope)) throw new ApiError(404, 'Campaign not found.');
    return campaign;
  }

  page(principal: Principal, status: CampaignStatus | undefined, skip: number, take: number) {
    assertEveryBranch(principal);
    return this.campaigns.page({ providerId: providerScopeOf(principal), status }, skip, take);
  }

  async recipients(principal: Principal, id: string, status: RecipientStatus | undefined, skip: number, take: number) {
    await this.find(principal, id);
    return this.campaigns.recipients(id, status, skip, take);
  }

  private async assertUsable(details: CampaignDetails): Promise<void> {
    const problems: Array<[string, string | null]> = [
      ['bodyEn', campaignTextProblem(details.bodyEn, 'The English message')],
      ['bodyAm', campaignTextProblem(details.bodyAm, 'The Amharic message')],
    ];
    for (const [field, problem] of problems) if (problem) throw new ApiError(400, problem, field);
    if (details.startDay < today()) throw new ApiError(400, 'The start day has passed.', 'startOn');
    if (details.providerId && !(await this.directory.providerName(details.providerId))) {
      throw new ApiError(404, 'Provider not found.', 'providerId');
    }
    const { group, productId, days } = details.audience;
    if (productId && (group === 'ALL' || group === 'NEVER_BORROWED')) {
      throw new ApiError(400, 'A product only applies to borrowers who have its loan.', 'productId');
    }
    if (days !== null && group !== 'DUE_SOON' && group !== 'OVERDUE') {
      throw new ApiError(400, 'Days only apply to borrowers who are due soon or late.', 'days');
    }
  }

  /** Who would get it, who is left out, and what it would say. */
  async preview(principal: Principal, input: CampaignDetails) {
    const details = this.own(principal, input);
    await this.assertUsable(details);
    const query = { ...details, today: today() };
    const [count, sample, limit, language, platform, lender] = await Promise.all([
      this.campaigns.count(query),
      this.campaigns.sample(query, SAMPLE),
      this.settings.campaignDailyLimit(),
      this.settings.smsLanguage(),
      this.settings.platformName(),
      this.directory.providerName(details.providerId),
    ]);
    const body = language === 'am' ? details.bodyAm : details.bodyEn;
    const say = (text: string, fullName: string | null, am: boolean) =>
      campaignMessage(text, {
        fullName,
        lender: lender ?? platform,
        platform,
        fallbackName: am ? 'ደንበኛችን' : 'Customer',
      });
    return {
      ...count,
      language,
      dailyLimit: limit,
      days: daysToSend(count.recipients, limit),
      smsConfigured: this.sms.configured,
      english: smsParts(say(details.bodyEn, 'Abebe', false)),
      amharic: smsParts(say(details.bodyAm, 'አበበ', true)),
      sample: sample.map((s) => ({
        name: s.fullName,
        phone: maskPhone(s.phoneNumber),
        message: say(body, s.fullName, language === 'am'),
      })),
    };
  }

  async create(principal: Principal, input: CampaignDetails): Promise<string> {
    const details = this.own(principal, input);
    await this.assertUsable(details);
    const { id } = await this.campaigns.create(details, { id: principal.userId, name: principal.username });
    await this.audit.record({
      ...staffActor(principal),
      action: 'SMS_CAMPAIGN_DRAFTED',
      entity: 'SmsCampaign',
      entityId: id,
      details: { name: details.name, purpose: details.purpose, audience: details.audience },
    });
    return id;
  }

  /** A draft nobody is deciding on (the caller checks that no request is waiting). */
  async revise(principal: Principal, id: string, version: number, input: CampaignDetails): Promise<void> {
    const current = await this.find(principal, id);
    if (current.status !== 'DRAFT') throw new ApiError(409, 'Only a draft can be changed.');
    const details = this.own(principal, input);
    await this.assertUsable(details);
    if (!(await this.campaigns.revise(id, version, details))) {
      throw new ApiError(409, 'Someone else has changed this campaign. Open it again.');
    }
    await this.audit.record({
      ...staffActor(principal),
      action: 'SMS_CAMPAIGN_CHANGED',
      entity: 'SmsCampaign',
      entityId: id,
      details: { name: details.name, purpose: details.purpose, audience: details.audience },
    });
  }

  /** What a checker would find wrong, told to the maker. */
  async checkStart(campaign: CampaignRecord): Promise<{ recipients: number; optedOut: number }> {
    if (campaign.status !== 'DRAFT') throw new ApiError(409, 'This campaign has already been started or cancelled.');
    await this.assertUsable(campaign);
    const count = await this.campaigns.count({ ...campaign, today: today() });
    if (count.recipients === 0) throw new ApiError(409, 'Nobody is in this group.');
    return count;
  }

  /**
   * Starts an approved campaign: the group is fixed now, one row per person.
   * A campaign edited after the request was made is refused.
   */
  start(id: string, version: number, maker: string, actor: LendingActor): Promise<number> {
    return this.tx.run(
      async () => {
        const campaign = await this.campaigns.find(id);
        if (!campaign) throw new ApiError(404, 'Campaign not found.');
        if (campaign.version !== version) {
          throw new ApiError(409, 'The campaign was changed after it was sent for approval.');
        }
        await this.checkStart(campaign);
        const recipients = await this.campaigns.fixRecipients(id, { ...campaign, today: today() });
        const moved = await this.campaigns.move(id, ['DRAFT'], 'SENDING', {
          approvedBy: actor.name ?? actor.id,
          at: new Date(),
        });
        if (!moved) throw new ApiError(409, 'This campaign has already been started or cancelled.');
        this.audit.recordOnCommit({
          actorId: actor.id,
          actorName: actor.name,
          actorType: actor.type,
          action: 'SMS_CAMPAIGN_STARTED',
          entity: 'SmsCampaign',
          entityId: id,
          details: {
            name: campaign.name,
            purpose: campaign.purpose,
            audience: describeAudience(campaign.audience),
            recipients,
            requestedBy: maker,
          },
        });
        return recipients;
      },
      { ...RETRY_DEADLOCKS, timeoutMs: 180_000 },
    );
  }

  /** Stopping needs no second person; it only means fewer messages. */
  async pause(principal: Principal, id: string): Promise<void> {
    await this.change(principal, id, ['SENDING'], 'PAUSED', 'SMS_CAMPAIGN_PAUSED', 'Only a campaign that is sending can be paused.');
  }

  /** Goes on with what was approved. */
  async resume(principal: Principal, id: string): Promise<void> {
    await this.change(principal, id, ['PAUSED'], 'SENDING', 'SMS_CAMPAIGN_RESUMED', 'Only a paused campaign can go on.');
  }

  async cancel(principal: Principal, id: string): Promise<void> {
    await this.change(principal, id, ['DRAFT', 'SENDING', 'PAUSED'], 'CANCELLED', 'SMS_CAMPAIGN_CANCELLED', 'This campaign is over.');
  }

  private async change(
    principal: Principal,
    id: string,
    from: CampaignStatus[],
    to: CampaignStatus,
    action: string,
    refusal: string,
  ): Promise<void> {
    const campaign = await this.find(principal, id);
    if (!(await this.campaigns.move(id, from, to))) throw new ApiError(409, refusal);
    await this.audit.record({
      ...staffActor(principal),
      action,
      entity: 'SmsCampaign',
      entityId: id,
      details: { name: campaign.name, counts: campaign.counts },
    });
  }

  // ── Consent ───────────────────────────────────────────────────────────────

  acceptsOffers(borrowerId: string): Promise<boolean> {
    return this.campaigns.acceptsOffers(borrowerId);
  }

  async setOffers(borrowerId: string, accepts: boolean, actor: LendingActor): Promise<void> {
    if ((await this.campaigns.acceptsOffers(borrowerId)) === accepts) return;
    await this.campaigns.setOffers(borrowerId, accepts, new Date());
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.type,
      action: accepts ? 'SMS_OFFERS_ACCEPTED' : 'SMS_OFFERS_DECLINED',
      entity: 'Borrower',
      entityId: borrowerId,
    });
  }
}
