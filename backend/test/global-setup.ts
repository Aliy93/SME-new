import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The password every seeded demo user has in this run, and the MFA user's TOTP secret. */
    seedPassword: string;
    seedTotpSecret: string;
  }
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Runs once before the API tests: checks DATABASE_URL points at a throwaway
 * database, creates it and applies every migration with the same script the
 * migrate container runs on deploy, then loads the development seed (the
 * permission catalogue, the standard roles and the demo users the tests sign
 * in with, whose password is made up for this run).
 */
export default function setup(project: TestProject): void {
  const url = process.env.DATABASE_URL;

  if (!url) {
    throw new Error('DATABASE_URL is not set. The API tests need a throwaway SQL Server database (its name ending in _test).');
  }

  const database = /;database=([^;]+)/i.exec(url)?.[1] ?? '';

  // The tests write rows, and the audit trail is append-only, so never let
  // them near a shared database.
  if (!/_(test|ci|e2e)$/.test(database)) {
    throw new Error(
      `Refusing to run the API tests against database "${database}". ` +
        'Point DATABASE_URL at a throwaway database whose name ends in _test, _ci or _e2e.',
    );
  }

  execFileSync(process.execPath, ['scripts/db-setup.js'], { stdio: 'inherit' });

  const seedPassword = `Aa1!${randomBytes(18).toString('base64url')}`;
  const seedTotpSecret = [...randomBytes(32)].map((b) => BASE32[b % 32]!).join('');
  project.provide('seedPassword', seedPassword);
  project.provide('seedTotpSecret', seedTotpSecret);

  // tsx through node, like the workspace CLI: no npx and no shell.
  execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', '--conditions=development', 'prisma/seed.ts'], {
    stdio: 'inherit',
    env: { ...process.env, SEED_PASSWORD: seedPassword, SEED_TOTP_SECRET: seedTotpSecret },
  });
}
