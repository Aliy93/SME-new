import { Inject, Injectable, Logger } from '@nestjs/common';
import { SMS_GATEWAY, type SmsGateway } from '#core/application/ports/sms.port.js';
import { businessHour, dayStart, today } from '#modules/lending/domain/business-date.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  NOTIFICATION_LOG,
  type NotificationLogRepository,
} from '#modules/lending/notifications/application/ports/notification.repositories.js';
import { campaignMessage, withinHours } from '../domain/campaign.js';
import { CAMPAIGNS, type CampaignRepository } from './ports/campaign.repository.js';

/** The delivery log's name for a campaign message. */
export const CAMPAIGN_TEMPLATE = 'CAMPAIGN';

const BATCH = 10;
/** What one pass may take; the next pass goes on. */
const BUDGET_MS = 20_000;
/** A person taken this long ago was taken by a process that stopped. */
const STOPPED_MS = 10 * 60_000;
/** A gateway that refuses this many in a row is down: the campaign waits for staff. */
const FAILURES_IN_A_ROW = 5;

export type SenderOutcome = { sent: number; failed: number; skipped: number; waiting?: string };

/**
 * Sends approved campaigns: within the hours and the daily limit of the
 * settings, a few at a time, each person once. A person is marked before the
 * gateway is called and never taken again, so a crash loses at most the
 * messages in flight and repeats none.
 */
@Injectable()
export class SmsCampaignSender {
  private readonly logger = new Logger('SmsCampaigns');

  constructor(
    @Inject(CAMPAIGNS) private readonly campaigns: CampaignRepository,
    @Inject(NOTIFICATION_LOG) private readonly log: NotificationLogRepository,
    @Inject(SMS_GATEWAY) private readonly sms: SmsGateway,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
  ) {}

  async run(now: Date = new Date()): Promise<SenderOutcome> {
    const outcome: SenderOutcome = { sent: 0, failed: 0, skipped: 0 };
    await this.campaigns.markUnknown(new Date(now.getTime() - STOPPED_MS));
    const day = today(now);
    const waiting = await this.campaigns.sending(day);
    if (waiting.length === 0) return outcome;

    const [enabled, from, to, limit, language, platform] = await Promise.all([
      this.settings.notificationsEnabled(),
      this.settings.campaignFromHour(),
      this.settings.campaignToHour(),
      this.settings.campaignDailyLimit(),
      this.settings.smsLanguage(),
      this.settings.platformName(),
    ]);
    if (!enabled) return { ...outcome, waiting: 'Borrower SMS is switched off in Settings.' };
    if (!this.sms.configured) return { ...outcome, waiting: 'No SMS provider is configured.' };
    if (!withinHours(businessHour(now), from, to)) return { ...outcome, waiting: 'Outside the sending hours.' };
    let left = limit - (await this.campaigns.sentSince(dayStart(day)));

    const deadline = Date.now() + BUDGET_MS;
    for (const campaign of waiting) {
      const amharic = language === 'am';
      let inARow = 0;
      while (left > 0 && Date.now() < deadline) {
        // Paused or cancelled between two batches: nobody else is written to.
        if ((await this.campaigns.statusOf(campaign.id)) !== 'SENDING') break;
        const people = await this.campaigns.claim(campaign.id, Math.min(BATCH, left));
        if (people.length === 0) break;
        for (const person of people) {
          const skip = !person.active
            ? 'The borrower is blocked or was merged.'
            : campaign.purpose === 'OFFER' && person.optedOut
              ? 'The borrower asked for no offers.'
              : null;
          if (skip) {
            await this.campaigns.finish(person.id, 'SKIPPED', skip);
            outcome.skipped += 1;
            continue;
          }
          const body = campaignMessage(amharic ? campaign.bodyAm : campaign.bodyEn, {
            fullName: person.fullName,
            lender: campaign.lender || platform,
            platform,
            fallbackName: amharic ? 'ደንበኛችን' : 'Customer',
          });
          const result = await this.sms.send(person.phoneNumber, body);
          left -= 1;
          await this.campaigns.finish(person.id, result.ok ? 'SENT' : 'FAILED', result.error ?? null);
          await this.log.record({
            recipient: person.phoneNumber,
            template: CAMPAIGN_TEMPLATE,
            body,
            status: result.ok ? 'SENT' : 'FAILED',
            error: result.ok ? null : (result.error ?? 'Unknown error').slice(0, 1000),
            entity: 'SmsCampaign',
            entityId: campaign.id,
            providerId: campaign.providerId,
          });
          if (result.ok) {
            outcome.sent += 1;
            inARow = 0;
          } else {
            outcome.failed += 1;
            inARow += 1;
          }
        }
        if (inARow >= FAILURES_IN_A_ROW) {
          await this.stopFor(campaign.id, inARow);
          break;
        }
      }
      if ((await this.campaigns.queued(campaign.id)) === 0) await this.complete(campaign.id);
      if (left <= 0) return { ...outcome, waiting: 'The daily limit is reached.' };
    }
    return outcome;
  }

  private async stopFor(campaignId: string, failures: number): Promise<void> {
    if (!(await this.campaigns.move(campaignId, ['SENDING'], 'PAUSED'))) return;
    this.logger.error({ campaignId, failures }, 'Campaign paused: the SMS provider keeps refusing');
    await this.audit.record({
      actorId: 'SYSTEM',
      actorType: 'SYSTEM',
      action: 'SMS_CAMPAIGN_PAUSED',
      entity: 'SmsCampaign',
      entityId: campaignId,
      details: { reason: 'The SMS provider kept refusing messages', failures },
    });
  }

  private async complete(campaignId: string): Promise<void> {
    if (!(await this.campaigns.move(campaignId, ['SENDING'], 'COMPLETED', { at: new Date() }))) return;
    const campaign = await this.campaigns.find(campaignId);
    await this.audit.record({
      actorId: 'SYSTEM',
      actorType: 'SYSTEM',
      action: 'SMS_CAMPAIGN_COMPLETED',
      entity: 'SmsCampaign',
      entityId: campaignId,
      details: { counts: campaign?.counts },
    });
  }
}
