import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import type { SmsGateway } from '#core/application/ports/sms.port.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { HttpSmsGateway } from '#core/infrastructure/sms/http-sms.gateway.js';
import type { MfaChallenge } from '#modules/auth/application/ports/auth.ports.js';
import type { User } from '#modules/users/domain/user.entity.js';
import { SmsMfaProvider } from './sms.mfa-provider.js';

const user = { id: 'u1', phoneNumber: '+251911223344' } as User;
const challenge = (id: string, state: Record<string, string> | undefined) => ({ id, state }) as unknown as MfaChallenge;
const codeIn = (text: string) => /code is (\d{6})/.exec(text)?.[1] ?? '';

/** Everything any logger was given. */
let logged: string[];

beforeEach(() => {
  logged = [];
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const gateway = (over: Partial<SmsGateway> = {}) => {
  const texts: string[] = [];
  const fake: SmsGateway = {
    configured: true,
    send: (_to, text) => {
      texts.push(text);
      return Promise.resolve({ ok: true });
    },
    ...over,
  };
  return { mfa: new SmsMfaProvider(fake), texts };
};

describe('the staff second factor by SMS', () => {
  it('sends the code, names the masked number only, and accepts that code for its challenge', async () => {
    const { mfa, texts } = gateway();
    const started = await mfa.initiate(user, 'c1');
    const code = codeIn(texts[0]!);
    expect(code).toMatch(/^\d{6}$/);
    expect(started.deliveryHint).toBe('Code sent by SMS to ••••3344');
    expect(JSON.stringify(started)).not.toContain(code);
    await expect(mfa.verify(user, code, challenge('c1', started.state))).resolves.toBe(true);
    // the hash is tied to the challenge
    await expect(mfa.verify(user, code, challenge('c2', started.state))).resolves.toBe(false);
    await expect(mfa.verify(user, 'abcdef', challenge('c1', started.state))).resolves.toBe(false);
    await expect(mfa.verify(user, code, challenge('c1', undefined))).resolves.toBe(false);
  });

  it('is refused without an SMS provider or a phone number', async () => {
    const unset = gateway({ configured: false });
    await expect(unset.mfa.initiate(user, 'c1')).rejects.toMatchObject({ code: 'AUTH_MFA_METHOD_UNSUPPORTED' });
    expect(unset.texts).toEqual([]);
    const noPhone = gateway();
    await expect(noPhone.mfa.initiate({ ...user, phoneNumber: null } as User, 'c1')).rejects.toMatchObject({
      code: 'AUTH_MFA_METHOD_UNSUPPORTED',
    });
  });

  it('does not start a challenge whose code was not sent', async () => {
    const { mfa } = gateway({ send: () => Promise.resolve({ ok: false, error: 'Provider responded 500' }) });
    await expect(mfa.initiate(user, 'c1')).rejects.toMatchObject({ code: 'EXTERNAL_SERVICE_UNAVAILABLE' });
  });

  it.each([
    ['repeats the message', 200, (text: string) => `OK sent "${text}" to 0911223344`],
    ['answers in JSON', 200, (text: string) => JSON.stringify({ status: 'queued', text })],
    ['fails and repeats it', 500, (text: string) => `Error: could not send ${text}`],
    ['answers with a PHP error', 200, (text: string) => `<b>Warning</b>: ${text}`],
  ])('writes the code to no log when the provider %s', async (_name, status, answer) => {
    let sent = '';
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: RequestInit) => {
        sent = new URLSearchParams(init.body as string).get('text') ?? '';
        return Promise.resolve(new Response(answer(sent), { status }));
      }),
    );
    const real = new HttpSmsGateway(
      { sms: { url: 'https://sms.test/send', apiKey: 'key-1' } } as unknown as AppConfig,
      new ExternalApiClientFactory(),
    );
    const outcome = await new SmsMfaProvider(real).initiate(user, 'c1').catch((error: unknown) => error);
    const code = codeIn(sent);
    expect(code).toMatch(/^\d{6}$/);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged.join('\n')).not.toContain(code);
    expect(logged.join('\n')).not.toContain('key-1');
    expect(outcome instanceof Error ? outcome.message : '').not.toContain(code);
  });
});
