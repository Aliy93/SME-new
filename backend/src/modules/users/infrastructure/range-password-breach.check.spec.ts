import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import { PasswordPolicyService } from '../application/password-policy.service.js';
import type { SecurityPolicy } from '../domain/password-policy.js';
import { RangePasswordBreachCheck } from './range-password-breach.check.js';

const BREACHED = 'Blue-Harbor-2031!';
const sha1 = createHash('sha1').update(BREACHED).digest('hex').toUpperCase();
const check = (url: string | null) =>
  new RangePasswordBreachCheck({ securityPolicy: { passwordBreachUrl: url } } as unknown as AppConfig);

let asked: string[];
let warnings: unknown[][];
const answers = (body: string | Error, status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      asked.push(url);
      return body instanceof Error ? Promise.reject(body) : Promise.resolve(new Response(body, { status }));
    }),
  );

beforeEach(() => {
  asked = [];
  warnings = [];
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((...args: unknown[]) => void warnings.push(args));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the breached-password lookup', () => {
  it('asks nobody when it is off', async () => {
    answers('');
    await expect(check(null).isBreached(BREACHED)).resolves.toBe(false);
    expect(asked).toEqual([]);
  });

  it('sends five characters of the hash and compares the rest here', async () => {
    answers(`0000000000000000000000000000000000A:3\r\n${sha1.slice(5)}:17\r\n`);
    await expect(check('https://mirror.bank.test/range').isBreached(BREACHED)).resolves.toBe(true);
    expect(asked).toEqual([`https://mirror.bank.test/range/${sha1.slice(0, 5)}`]);
  });

  it('ignores padding lines and other suffixes', async () => {
    answers(`${sha1.slice(5)}:0\r\n0000000000000000000000000000000000A:9`);
    await expect(check('https://mirror.bank.test/range/').isBreached(BREACHED)).resolves.toBe(false);
  });

  it.each([
    ['down', new TypeError('fetch failed')],
    ['too slow', Object.assign(new Error('timeout'), { name: 'TimeoutError' })],
  ])('never blocks a change when the service is %s', async (_name, failure) => {
    answers(failure);
    await expect(check('https://mirror.bank.test/range/').isBreached(BREACHED)).resolves.toBe(false);
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings)).not.toContain(sha1.slice(0, 5));
  });

  it('never blocks a change on an error answer', async () => {
    answers(`${sha1.slice(5)}:17`, 503);
    await expect(check('https://mirror.bank.test/range/').isBreached(BREACHED)).resolves.toBe(false);
  });
});

describe('the password policy with the lookup on', () => {
  const rules = {
    minLength: 10,
    maxLength: 128,
    requireUppercase: true,
    requireLowercase: true,
    requireDigit: true,
    requireSymbol: true,
    historyCount: 5,
    maxAgeDays: 90,
    minAgeHours: 0,
    expiryWarningDays: 14,
    changeOnFirstLogin: true,
  };
  const subject = { username: 'selam', email: 'selam@nib.et', fullName: 'Selam Tesfaye' };
  const policy = (isBreached: (password: string) => Promise<boolean>) =>
    new PasswordPolicyService({ password: rules } as SecurityPolicy, {} as never, {} as never, { isBreached });

  it('refuses a breached password with its own reason', async () => {
    await expect(
      policy(() => Promise.resolve(true)).assertAcceptable(BREACHED, 'newPassword', subject),
    ).rejects.toMatchObject({ details: [{ field: 'newPassword', code: 'BREACHED' }] });
    await expect(
      policy(() => Promise.resolve(false)).assertAcceptable(BREACHED, 'newPassword', subject),
    ).resolves.toBeUndefined();
  });

  it('does not look up a password the local rules already refuse', async () => {
    const isBreached = vi.fn(() => Promise.resolve(true));
    await expect(policy(isBreached).assertAcceptable('short', 'newPassword', subject)).rejects.toThrow();
    expect(isBreached).not.toHaveBeenCalled();
  });
});
