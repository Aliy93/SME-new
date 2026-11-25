import type { Day } from '#modules/lending/domain/business-date.js';
import type { Audience, CampaignPurpose, CampaignStatus, RecipientStatus } from '#modules/lending/campaigns/domain/campaign.js';

export interface CampaignDetails {
  name: string;
  purpose: CampaignPurpose;
  providerId: string | null;
  audience: Audience;
  bodyEn: string;
  bodyAm: string;
  startDay: Day;
}

export interface CampaignRecord extends CampaignDetails {
  id: string;
  providerName: string | null;
  status: CampaignStatus;
  version: number;
  createdById: string;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  counts: Record<RecipientStatus, number>;
}

export interface RecipientRow {
  id: string;
  borrowerId: string;
  fullName: string | null;
  phoneNumber: string;
  status: RecipientStatus;
  error: string | null;
  sentAt: Date | null;
}

export interface ClaimedRecipient {
  id: string;
  borrowerId: string;
  phoneNumber: string;
  fullName: string | null;
  /** Whether they may still be written to: the group was fixed when the campaign was approved. */
  active: boolean;
  optedOut: boolean;
}

export interface AudienceQuery {
  purpose: CampaignPurpose;
  providerId: string | null;
  audience: Audience;
  today: Day;
}

export interface AudienceCount {
  /** Will receive the message. */
  recipients: number;
  /** Left out: they asked for no offers. */
  optedOut: number;
}

export interface CampaignRepository {
  create(details: CampaignDetails, by: { id: string; name: string }): Promise<{ id: string }>;
  find(id: string): Promise<CampaignRecord | null>;
  page(
    filter: { providerId: string | null; status?: CampaignStatus },
    skip: number,
    take: number,
  ): Promise<{ rows: CampaignRecord[]; total: number }>;
  /** False when it is not a draft of that version any more. */
  revise(id: string, version: number, details: CampaignDetails): Promise<boolean>;
  /** Moves a campaign from one of the statuses; false when it is in none of them. */
  move(id: string, from: readonly CampaignStatus[], to: CampaignStatus, extra?: { approvedBy?: string; at?: Date }): Promise<boolean>;
  count(query: AudienceQuery): Promise<AudienceCount>;
  sample(query: AudienceQuery, take: number): Promise<Array<{ fullName: string | null; phoneNumber: string }>>;
  /** Fixes the group: one row per person, whatever is there already. Returns how many there are. */
  fixRecipients(campaignId: string, query: AudienceQuery): Promise<number>;
  recipients(campaignId: string, status: RecipientStatus | undefined, skip: number, take: number): Promise<{ rows: RecipientRow[]; total: number }>;

  // ── Sending ───────────────────────────────────────────────────────────────
  /** Campaigns that may send today, oldest first. */
  sending(today: Day): Promise<Array<{ id: string; purpose: CampaignPurpose; bodyEn: string; bodyAm: string; providerId: string | null; lender: string }>>;
  statusOf(id: string): Promise<CampaignStatus | null>;
  /** Takes the next people for this process alone; nobody is ever taken twice. */
  claim(campaignId: string, take: number): Promise<ClaimedRecipient[]>;
  finish(id: string, status: 'SENT' | 'FAILED' | 'SKIPPED', error: string | null): Promise<void>;
  /** People taken by a process that stopped: whether they got the message is not known. */
  markUnknown(claimedBefore: Date): Promise<number>;
  /** Messages handed to the gateway since a moment, over all campaigns. */
  sentSince(since: Date): Promise<number>;
  queued(campaignId: string): Promise<number>;

  // ── Consent ───────────────────────────────────────────────────────────────
  acceptsOffers(borrowerId: string): Promise<boolean>;
  setOffers(borrowerId: string, accepts: boolean, at: Date): Promise<void>;
}

export const CAMPAIGNS = Symbol('CampaignRepository');
