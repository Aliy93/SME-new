import { describe, expect, it } from 'vitest';
import { appConfig } from '@/infrastructure/config/app.config';
import { sessionState, toSessionData } from './session-data';

const tokens = (idleTimeoutSeconds: number) =>
  ({
    accessToken: 'a',
    accessTokenExpiresAt: new Date(Date.now() + 900_000).toISOString(),
    refreshToken: 'r',
    refreshTokenExpiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
    sessionId: 's1',
    idleTimeoutSeconds,
  }) as never;
const user = { id: 'u1', permissions: [], roles: [] } as never;

describe('the idle timeout of a console session', () => {
  it('is the security policy’s, which the backend sends at sign-in (30 minutes)', () => {
    expect(appConfig.auth.idleTimeoutMinutes).toBeUndefined();
    expect(toSessionData(tokens(1800), user).idleTimeoutSeconds).toBe(1800);
  });

  it('can only be made stricter by the console', () => {
    expect(toSessionData(tokens(1800), user, 600).idleTimeoutSeconds).toBe(600);
    expect(toSessionData(tokens(1800), user, 3600).idleTimeoutSeconds).toBe(1800);
  });

  it('signs out after it, not before', () => {
    const data = toSessionData(tokens(1800), user);
    expect(sessionState({ ...data, lastActivity: Date.now() - 29 * 60_000 })).toBe('active');
    expect(sessionState({ ...data, lastActivity: Date.now() - 31 * 60_000 })).toBe('idle');
  });
});
