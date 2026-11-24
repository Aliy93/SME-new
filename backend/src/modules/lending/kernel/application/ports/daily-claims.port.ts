import type { Day } from '#modules/lending/domain/business-date.js';

/**
 * Once-per-business-day jobs (due-date and document-expiry reminders): the
 * first caller for a day gets the claim, every other one — another pass, or
 * another instance — does not.
 */
export interface DailyClaims {
  claim(job: string, day: Day): Promise<boolean>;
}

export const DAILY_CLAIMS = Symbol('DailyClaims');
