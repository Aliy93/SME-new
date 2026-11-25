import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '#config/app-config.js';
import { MemoryKeyValueStore } from '#core/infrastructure/kv/memory-key-value.store.js';
import { BorrowerSessionsUnavailable } from '../application/ports/borrower-sessions.port.js';
import { KvBorrowerSessions } from './kv-borrower-sessions.js';

const MINUTE = 60_000;
const config = (testLogin = true, key = 'k'.repeat(40)) =>
  ({
    lending: {
      sessionKey: new TextEncoder().encode(key),
      borrowerIdleMinutes: 15,
      borrowerSessionHours: 1,
      dev: { testLogin },
    },
  }) as unknown as AppConfig;

const borrower = { borrowerId: 'b1', phone: '251911223344', superAppToken: 'super-app-token-value' };

let kv: MemoryKeyValueStore;
let sessions: KvBorrowerSessions;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-25T08:00:00Z') });
  kv = new MemoryKeyValueStore('t:');
  sessions = new KvBorrowerSessions(kv, config());
});
afterEach(async () => {
  await kv.close();
  vi.useRealTimers();
});

describe('a borrower session', () => {
  it('is opened by its id alone, and the id holds nothing', async () => {
    const { token } = await sessions.create(borrower);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const verified = await sessions.verify(token);
    expect(verified?.session).toMatchObject(borrower);
    for (const bad of [null, '', 'x', `${token}x`, token.slice(1), `${'A'.repeat(43)}`, token.toUpperCase()]) {
      await expect(sessions.verify(bad), String(bad)).resolves.toBeNull();
    }
  });

  it('leaves neither the id nor the super-app token readable in the store', async () => {
    const written: string[] = [];
    const spy = vi.spyOn(kv, 'set').mockImplementation((key, value) => {
      written.push(key, value);
      return Promise.resolve(true);
    });
    const { token } = await sessions.create(borrower);
    expect(spy).toHaveBeenCalledOnce();
    expect(written.join()).not.toContain(token);
    expect(written.join()).not.toContain(borrower.superAppToken);
    expect(written.join()).not.toContain(borrower.phone);
  });

  it('ends at once on sign-out, and cannot be slid back', async () => {
    const { token } = await sessions.create(borrower);
    const other = await sessions.create(borrower);
    await sessions.end(token);
    await expect(sessions.verify(token)).resolves.toBeNull();
    await expect(sessions.verify(other.token)).resolves.not.toBeNull();
  });

  it('ends on every device when the borrower is blocked, and no one else’s', async () => {
    const mine = [await sessions.create(borrower), await sessions.create(borrower)];
    const theirs = await sessions.create({ ...borrower, borrowerId: 'b2', phone: '251911000002' });
    await expect(sessions.endAll('b1')).resolves.toBe(2);
    for (const { token } of mine) await expect(sessions.verify(token)).resolves.toBeNull();
    await expect(sessions.verify(theirs.token)).resolves.not.toBeNull();
    await expect(sessions.endAll('b1')).resolves.toBe(0);
  });

  it('ends after the idle window unless it is used', async () => {
    const { token } = await sessions.create(borrower);
    vi.advanceTimersByTime(14 * MINUTE);
    const used = await sessions.verify(token);
    expect(used?.renewed).toMatchObject({ token });
    vi.advanceTimersByTime(14 * MINUTE);
    await expect(sessions.verify(token)).resolves.not.toBeNull();
    vi.advanceTimersByTime(16 * MINUTE);
    await expect(sessions.verify(token)).resolves.toBeNull();
  });

  it('moves its clock at most once a minute', async () => {
    const { token } = await sessions.create(borrower);
    vi.advanceTimersByTime(30_000);
    expect((await sessions.verify(token))?.renewed).toBeNull();
    vi.advanceTimersByTime(45_000);
    expect((await sessions.verify(token))?.renewed).not.toBeNull();
    expect((await sessions.verify(token))?.renewed).toBeNull();
  });

  it('ends at the absolute limit however much it is used', async () => {
    const { token, expiresAt } = await sessions.create(borrower);
    expect(expiresAt.getTime()).toBe(Date.now() + 15 * MINUTE);
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(10 * MINUTE);
      const verified = await sessions.verify(token);
      expect(verified, `after ${(i + 1) * 10} minutes`).not.toBeNull();
      if (verified?.renewed) {
        expect(verified.renewed.expiresAt.getTime()).toBeLessThanOrEqual(Date.parse('2026-11-25T09:00:00Z'));
      }
    }
    vi.advanceTimersByTime(11 * MINUTE);
    await expect(sessions.verify(token)).resolves.toBeNull();
  });

  it('of the test sign-in dies with the test switch; a real one needs its super-app token', async () => {
    const { token } = await sessions.create({ ...borrower, superAppToken: '', isTest: true });
    await expect(sessions.verify(token)).resolves.not.toBeNull();
    await expect(new KvBorrowerSessions(kv, config(false)).verify(token)).resolves.toBeNull();
    const real = await sessions.create({ ...borrower, superAppToken: '' });
    await expect(sessions.verify(real.token)).resolves.toBeNull();
  });

  it('written with another secret is not a session', async () => {
    const { token } = await sessions.create(borrower);
    await expect(new KvBorrowerSessions(kv, config(true, 'z'.repeat(40))).verify(token)).resolves.toBeNull();
  });

  it('says so when the store is down, instead of signing the borrower out', async () => {
    const { token } = await sessions.create(borrower);
    vi.spyOn(kv, 'get').mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(sessions.verify(token)).rejects.toThrow(BorrowerSessionsUnavailable);
    vi.spyOn(kv, 'set').mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(sessions.create(borrower)).rejects.toThrow(BorrowerSessionsUnavailable);
  });
});
