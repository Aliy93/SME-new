import { hkdfSync } from 'node:crypto';
import { z } from 'zod';

/**
 * Configuration of the lending module (SME Lending), validated at startup with
 * the rest of the environment. Names used by the previous SME deployments are
 * accepted where noted (EXTERNAL_API_URL, NIB_PAYMENT_URL, SMS_URL, …), so an
 * existing environment keeps working.
 */

const optionalText = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : undefined));
const optionalUrl = optionalText.refine((v) => v === undefined || /^https?:\/\//i.test(v), {
  message: 'must be an http(s) URL',
});
const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true'));
/** A number clamped into range, so a typo cannot widen a security limit. */
const clamped = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v) => {
      const n = Number(v);
      return Math.min(max, Math.max(min, Number.isFinite(n) && v?.trim() ? n : fallback));
    });

/** Values shipped in templates. A deployment carrying one of these is unconfigured. */
const PLACEHOLDERS = new Set([
  'change-me',
  'change_me',
  'change-me-to-a-long-random-string',
  'changeme',
  'secret',
  'password',
  'merchant-signing-key',
  'your-secret-here',
  'todo',
  'placeholder',
]);
export const isPlaceholderSecret = (value: string): boolean =>
  PLACEHOLDERS.has(value.trim().toLowerCase());

export const lendingEnvFields = {
  /** Signs borrower session tokens. Production: required, 32+ characters. */
  SESSION_SECRET: optionalText,
  /** Header x-cron-secret of POST /lending/cron/tick (24+ characters). Unset: the endpoint refuses every call. */
  CRON_SECRET: optionalText,
  BORROWER_IDLE_MINUTES: clamped(30, 5, 240),
  BORROWER_SESSION_HOURS: clamped(8, 1, 24),
  /** Minutes east of UTC that define "a day" for interest, due dates and arrears (180 = East Africa Time). */
  BUSINESS_UTC_OFFSET_MINUTES: clamped(180, -720, 840),
  /** Development only: pins "today" (YYYY-MM-DD). */
  BUSINESS_DATE_OVERRIDE: optionalText.refine(
    (v) => v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v),
    { message: 'must be YYYY-MM-DD' },
  ),

  TOKEN_VALIDATION_API_URL: optionalUrl,
  PAYMENT_URL: optionalUrl,
  NIB_PAYMENT_URL: optionalUrl,
  PAYMENT_KEY: optionalText,
  NIB_PAYMENT_KEY: optionalText,
  ACCOUNT_NO: optionalText,
  COMPANY_NAME: optionalText,
  CALLBACK_URL: optionalUrl,
  /** Unset: strict (a callback whose signature does not verify is refused). */
  PAYMENT_CALLBACK_STRICT: flag(true),

  CBS_ACCOUNTS_URL: optionalUrl,
  EXTERNAL_API_URL: optionalUrl,
  CBS_DISBURSEMENT_URL: optionalUrl,
  EXTERNAL_DISBURSEMENT_URL: optionalUrl,
  CBS_CUSTOMER_INFO_URL: optionalUrl,
  EXTERNAL_CUSTOMER_INFO_URL: optionalUrl,
  CBS_STATEMENT_URL: optionalUrl,
  EXTERNAL_STATEMENT_URL: optionalUrl,
  CBS_API_USERNAME: optionalText,
  EXTERNAL_API_USERNAME: optionalText,
  CBS_API_PASSWORD: optionalText,
  EXTERNAL_API_PASSWORD: optionalText,
  /** "local" sends phone numbers as 09XXXXXXXX; the default sends 2519XXXXXXXX. */
  CBS_PHONE_FORMAT: z
    .enum(['local', 'international', ''])
    .optional()
    .transform((v) => (v === 'local' ? 'local' : 'international')),
  CBS_TIMEOUT_MS: clamped(20_000, 1_000, 120_000),
  /**
   * How long a payout waits for core banking's answer. An unanswered payout is
   * booked "not confirmed" until reconciliation, so it gets longer than a
   * lookup: at most 55 s, below the 60 s the borrower app and the console wait
   * for an application to be paid out.
   */
  CBS_DISBURSEMENT_TIMEOUT_MS: clamped(45_000, 5_000, 55_000),
  /** Customer information and statements, read in the background: a first statement takes minutes. */
  CBS_STATEMENT_TIMEOUT_MS: clamped(180_000, 5_000, 600_000),
  /** Borrowers whose bank records are read at the same time, per instance. */
  CBS_STATEMENT_WORKERS: clamped(3, 1, 20),

  SMS_API_URL: optionalUrl,
  SMS_URL: optionalUrl,
  SMS_API_KEY: optionalText,

  /** Borrower documents. Must not be web-served. */
  DOCUMENTS_DIR: optionalText,
  /** Seconds between lending maintenance passes. */
  WORKER_INTERVAL_SECONDS: clamped(60, 15, 3600),
  /** false: this process does not run lending maintenance (drive it with the cron endpoint or the worker). */
  LENDING_MAINTENANCE_JOB: flag(true),

  /** Development only: phone-number sign-in on /connect without a super-app token. */
  ALLOW_TEST_LOGIN: flag(false),
  /** Development only: sample accounts and always-successful disbursements. */
  CBS_SIMULATE: flag(false),
};

type LendingEnv = { [K in keyof typeof lendingEnvFields]?: z.output<(typeof lendingEnvFields)[K]> } & {
  [K in keyof typeof lendingEnvFields as undefined extends z.output<(typeof lendingEnvFields)[K]> ? never : K]: z.output<(typeof lendingEnvFields)[K]>;
};

export interface LendingConfig {
  /** Key the stored borrower sessions are encrypted with. */
  sessionKey: Uint8Array;
  borrowerIdleMinutes: number;
  borrowerSessionHours: number;
  cronSecret: string | null;
  calendar: { offsetMinutes: number; dateOverride: string | null };
  superApp: { tokenValidationUrl: string | null };
  gateway: {
    paymentUrl: string | null;
    key: string | null;
    /** Platform-wide collection account, for providers without their own. */
    accountNo: string | null;
    companyName: string | null;
    callbackUrl: string | null;
    strictCallbacks: boolean;
  };
  coreBanking: {
    accountsUrl: string | null;
    disbursementUrl: string | null;
    customerInfoUrl: string | null;
    statementUrl: string | null;
    username: string | null;
    password: string | null;
    phoneFormat: 'local' | 'international';
    /** Account lookups and customer information. */
    timeoutMs: number;
    /** Payouts: an unanswered one is booked "not confirmed" until reconciliation. */
    disbursementTimeoutMs: number;
    /** Customer information and statements, read in the background. */
    statementTimeoutMs: number;
    statementWorkers: number;
  };
  documentsDir: string;
  maintenance: { inProcess: boolean; intervalSeconds: number };
  /** Development switches; always off in production. */
  dev: { testLogin: boolean; simulateCoreBanking: boolean };
}

interface EnvIssueContext {
  addIssue(issue: { code: 'custom'; path: string[]; message: string }): void;
}

/** Startup checks of the lending settings (see env.schema.ts). */
export function checkLendingEnv(
  env: LendingEnv & { NODE_ENV: string },
  ctx: EnvIssueContext,
): void {
  const production = env.NODE_ENV === 'production';
  const secret = env.SESSION_SECRET;
  if (secret !== undefined && (secret.length < 32 || isPlaceholderSecret(secret))) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_SECRET'],
      message: 'must be at least 32 random characters (not a template value)',
    });
  }
  if (production && secret === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['SESSION_SECRET'],
      message: 'is required in production (it encrypts the stored borrower sessions)',
    });
  }
  const cron = env.CRON_SECRET;
  if (cron !== undefined && (cron.length < 24 || isPlaceholderSecret(cron))) {
    ctx.addIssue({
      code: 'custom',
      path: ['CRON_SECRET'],
      message: 'must be at least 24 random characters (not a template value)',
    });
  }
  const key = env.PAYMENT_KEY ?? env.NIB_PAYMENT_KEY;
  if (key !== undefined && isPlaceholderSecret(key)) {
    ctx.addIssue({ code: 'custom', path: ['PAYMENT_KEY'], message: 'is a template value' });
  }
}

export function buildLendingConfig(
  env: LendingEnv & { NODE_ENV: string },
  fallbackSecret: Uint8Array,
): LendingConfig {
  const production = env.NODE_ENV === 'production';
  return {
    // Outside production a missing SESSION_SECRET is derived from the access
    // token secret, so a development checkout works out of the box.
    sessionKey: env.SESSION_SECRET
      ? new TextEncoder().encode(env.SESSION_SECRET)
      : new Uint8Array(hkdfSync('sha256', fallbackSecret, 'appcore', 'lending-borrower-session', 32)),
    borrowerIdleMinutes: env.BORROWER_IDLE_MINUTES,
    borrowerSessionHours: env.BORROWER_SESSION_HOURS,
    cronSecret: env.CRON_SECRET ?? null,
    calendar: {
      offsetMinutes: env.BUSINESS_UTC_OFFSET_MINUTES,
      dateOverride: production ? null : (env.BUSINESS_DATE_OVERRIDE ?? null),
    },
    superApp: { tokenValidationUrl: env.TOKEN_VALIDATION_API_URL ?? null },
    gateway: {
      paymentUrl: env.PAYMENT_URL ?? env.NIB_PAYMENT_URL ?? null,
      key: env.PAYMENT_KEY ?? env.NIB_PAYMENT_KEY ?? null,
      accountNo: env.ACCOUNT_NO ?? null,
      companyName: env.COMPANY_NAME ?? null,
      callbackUrl: env.CALLBACK_URL ?? null,
      strictCallbacks: env.PAYMENT_CALLBACK_STRICT,
    },
    coreBanking: {
      accountsUrl: env.CBS_ACCOUNTS_URL ?? env.EXTERNAL_API_URL ?? null,
      disbursementUrl: env.CBS_DISBURSEMENT_URL ?? env.EXTERNAL_DISBURSEMENT_URL ?? null,
      customerInfoUrl: env.CBS_CUSTOMER_INFO_URL ?? env.EXTERNAL_CUSTOMER_INFO_URL ?? null,
      statementUrl: env.CBS_STATEMENT_URL ?? env.EXTERNAL_STATEMENT_URL ?? null,
      username: env.CBS_API_USERNAME ?? env.EXTERNAL_API_USERNAME ?? null,
      password: env.CBS_API_PASSWORD ?? env.EXTERNAL_API_PASSWORD ?? null,
      phoneFormat: env.CBS_PHONE_FORMAT,
      timeoutMs: env.CBS_TIMEOUT_MS,
      disbursementTimeoutMs: env.CBS_DISBURSEMENT_TIMEOUT_MS,
      statementTimeoutMs: env.CBS_STATEMENT_TIMEOUT_MS,
      statementWorkers: env.CBS_STATEMENT_WORKERS,
    },
    documentsDir: env.DOCUMENTS_DIR ?? './storage/documents',
    maintenance: {
      inProcess: env.LENDING_MAINTENANCE_JOB,
      intervalSeconds: env.WORKER_INTERVAL_SECONDS,
    },
    dev: {
      testLogin: !production && env.ALLOW_TEST_LOGIN,
      simulateCoreBanking: !production && env.CBS_SIMULATE,
    },
  };
}
