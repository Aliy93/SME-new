import 'reflect-metadata';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { INestApplicationContext } from '@nestjs/common';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { describe, expect, it } from 'vitest';
import { UNPREFIXED_ROUTES } from '#bootstrap/setup-app.js';
import { BorrowerSessionGuard } from '#modules/lending/borrower-app/presentation/borrower-session.guard.js';
import { collectRoutes } from './routes.js';

/*
 * Broken access control (CWE-285), the finding of the previous assessment:
 * reads declared @AuthenticatedOnly() answered staff whose role grants nothing,
 * while the screens showed "Access denied".
 *
 * Every endpoint open to any signed-in member of staff, and every endpoint
 * without a staff sign-in at all, is listed here with the reason it is safe. A
 * new one fails this test until it is reviewed and added; an endpoint that
 * serves the data of a screen takes the screen's permission instead.
 */

/** Self-service: the caller's own data, or filtered by permission inside. */
const SIGNED_IN_ONLY: Readonly<Record<string, string>> = {
  'GET /api/v1/account/activity': 'the caller’s own activity',
  'GET /api/v1/account/activity/summary': 'the caller’s own activity',
  'POST /api/v1/account/mfa/disable': 'the caller’s own second factor',
  'POST /api/v1/account/mfa/totp/confirm': 'the caller’s own second factor',
  'POST /api/v1/account/mfa/totp/setup': 'the caller’s own second factor',
  'POST /api/v1/account/password': 'the caller’s own password',
  'GET /api/v1/account/sessions': 'the caller’s own sessions',
  'DELETE /api/v1/account/sessions/:id': 'the caller’s own sessions',
  'POST /api/v1/account/sessions/revoke-others': 'the caller’s own sessions',
  'GET /api/v1/approvals': 'requests the caller may decide, made or decided (all: approvals:read)',
  'GET /api/v1/approvals/:id': 'maker, checker or eligible checker only (404 otherwise)',
  'POST /api/v1/approvals/:id/cancel': 'the maker only',
  'GET /api/v1/approvals/summary': 'the caller’s own counters',
  'POST /api/v1/auth/logout': 'the caller’s own session',
  'GET /api/v1/auth/me': 'the caller’s own profile',
  'GET /api/v1/auth/session': 'the caller’s own session',
  'GET /api/v1/documents': 'the document sources the caller may read',
  'GET /api/v1/documents/:source/:id/pdf': 'DocumentsService enforces the source’s permissions',
  'POST /api/v1/documents/:source/:id/send': 'the source’s permissions and documents:send',
  'GET /api/v1/lending/staff-scopes/me': 'the caller’s own scope',
  'GET /api/v1/notifications': 'the caller’s own notifications',
  'GET /api/v1/notifications/:id': 'the caller’s own notifications',
  'POST /api/v1/notifications/actions': 'the caller’s own notifications',
  'GET /api/v1/notifications/preferences': 'the caller’s own preferences',
  'PUT /api/v1/notifications/preferences': 'the caller’s own preferences',
  'GET /api/v1/notifications/summary': 'the caller’s own notifications',
  'GET /api/v1/options': 'the option sources the caller may read',
  'GET /api/v1/options/:source': 'OptionsService enforces the source’s permissions',
  'GET /api/v1/reference-data/lookups/:type': 'dropdown values (no records)',
  'GET /api/v1/settings/public': 'branding and display formats',
  'GET /api/v1/users/me': 'the caller’s own profile',
  'PATCH /api/v1/users/me': 'the caller’s own name and phone',
};

/** Reached without a staff session, and protected in another way. */
const PUBLIC: Readonly<Record<string, string>> = {
  'POST /api/v1/auth/login': 'the sign-in, rate limited',
  'POST /api/v1/auth/mfa/verify': 'the second step of the sign-in, rate limited',
  'GET /api/v1/auth/password-policy': 'the rules a new password must meet',
  'POST /api/v1/auth/password/change': 'takes the change token of a sign-in, rate limited',
  'POST /api/v1/auth/password/forgot': 'answers the same for every address, rate limited',
  'POST /api/v1/auth/password/reset': 'takes the reset token from the e-mail, rate limited',
  'POST /api/v1/auth/password/reset/check':
    'says whether a reset link still works (the token in the body, not the URL); changes nothing, rate limited',
  'POST /api/v1/auth/token/exchange': 'takes a token of the bank’s identity provider, rate limited',
  'POST /api/v1/auth/token/refresh': 'takes a refresh token, rate limited',
  'POST /api/v1/lending/app/auth/connect': 'a borrower’s sign-in: the super app validates the token',
  'POST /api/v1/lending/app/auth/logout': 'ends the session it is given',
  'POST /api/v1/lending/app/auth/test-login': 'refused unless ALLOW_TEST_LOGIN, which production refuses',
  'GET /api/v1/lending/app/branding': 'the platform’s name and logo',
  'POST /api/v1/lending/cron/tick': 'takes CRON_SECRET',
  'POST /api/v1/lending/payment-callback': 'the gateway’s token and signature',
  'POST /api/v1/lending/payment/callback': 'the gateway’s token and signature',
  'GET /health/live': 'liveness, no data',
  'GET /health/ready': 'readiness, no data',
};

type Controller = abstract new (...args: never[]) => object;

const MODULES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../modules');

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return /controllers?\.ts$/.test(name) ? [path] : [];
  });
}

/** Every exported controller class of the modules. */
async function allControllers(): Promise<Controller[]> {
  const found = new Set<Controller>();
  for (const file of controllerFiles(MODULES_DIR)) {
    const exports = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const value of Object.values(exports)) {
      if (typeof value === 'function' && Reflect.hasMetadata(PATH_METADATA, value)) {
        found.add(value as Controller);
      }
    }
  }
  return [...found];
}

const controllers = await allControllers();
const routes = collectRoutes(
  {
    get: () =>
      new Map([
        ['all', { controllers: new Map(controllers.map((c, i) => [`c${i}`, { metatype: c }])) }],
      ]),
  } as unknown as INestApplicationContext,
  { apiPrefix: 'api', defaultVersion: '1', unprefixed: UNPREFIXED_ROUTES },
);
const key = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
const named = (r: (typeof routes)[number]) => `${key(r)} (${r.controller}.${r.handler})`;

/** Controllers whose every endpoint takes a borrower's session. */
const borrowerGuarded = new Set(
  controllers
    .filter((c) =>
      ((Reflect.getMetadata(GUARDS_METADATA, c) ?? []) as unknown[]).includes(BorrowerSessionGuard),
    )
    .map((c) => c.name),
);

describe('the API', () => {
  it('was collected', () => {
    expect(routes.length).toBeGreaterThan(200);
    expect(borrowerGuarded).toEqual(new Set(['BorrowerAppController']));
  });

  it('declares who may call every endpoint', () => {
    expect(routes.filter((r) => r.access.kind === 'denied').map(named)).toEqual([]);
  });
});

describe('endpoints open to every signed-in member of staff', () => {
  it('are all reviewed self-service endpoints', () => {
    const unreviewed = routes.filter((r) => r.access.kind === 'authenticated' && !(key(r) in SIGNED_IN_ONLY));
    expect(unreviewed.map(named)).toEqual([]);
  });

  it('are still open as reviewed (the list follows the code)', () => {
    const current = new Map(routes.map((r) => [key(r), r.access.kind]));
    expect(Object.keys(SIGNED_IN_ONLY).filter((k) => current.get(k) !== 'authenticated')).toEqual([]);
  });

  it('do not include the approval policy or the pending badges', () => {
    for (const path of ['/api/v1/approvals/policy', '/api/v1/approvals/pending']) {
      expect(routes.find((r) => r.path === path)?.access.kind, path).toBe('restricted');
    }
  });
});

describe('endpoints without a staff session', () => {
  const open = routes.filter((r) => r.access.kind === 'public');

  it('take a borrower’s session, or are reviewed', () => {
    const unreviewed = open.filter((r) => !borrowerGuarded.has(r.controller) && !(key(r) in PUBLIC));
    expect(unreviewed.map(named)).toEqual([]);
  });

  it('are still public as reviewed (the list follows the code)', () => {
    const current = new Set(open.map(key));
    expect(Object.keys(PUBLIC).filter((k) => !current.has(k))).toEqual([]);
  });
});
