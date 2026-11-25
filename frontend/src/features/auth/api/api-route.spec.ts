import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bff, invoke, withCsrf } from '@/testing/bff';

vi.mock('server-only', () => ({}));
vi.mock('@/infrastructure/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn() },
}));
vi.mock('next/headers', async () => (await import('@/testing/bff')).nextHeadersModule());
vi.mock('@/infrastructure/config/env', async () => (await import('@/testing/bff')).envModule());
vi.mock('@/infrastructure/api/backend', async () =>
  (await import('@/testing/bff')).backendModule(),
);

const { isSameOrigin } = await import('./api-route');
const { csrfToken } = await import('./csrf.routes');
const { saveDisplayPreferences } =
  await import('@/features/profile/api/display-preferences.routes');
const { CSRF_FORWARD_HEADER } = await import('@/infrastructure/security/csrf');

beforeEach(() => bff.reset());

describe('the Origin of a state-changing request', () => {
  it('is our own host, or absent', () => {
    expect(isSameOrigin('https://sme.example.et', 'sme.example.et')).toBe(true);
    expect(isSameOrigin(null, 'sme.example.et')).toBe(true);
  });

  it.each([
    ['another site', 'https://evil.example', 'sme.example.et'],
    ['another port', 'https://sme.example.et:8443', 'sme.example.et'],
    ['a look-alike host', 'https://sme.example.et.evil.example', 'sme.example.et'],
    ['a sandboxed frame', 'null', 'sme.example.et'],
    ['garbage', 'not a url', 'sme.example.et'],
    ['an empty value', '', 'sme.example.et'],
    ['another scheme', 'app://sme.example.et', 'sme.example.et'],
    ['no host to compare with', 'https://sme.example.et', null],
  ])('refuses %s', (_name, origin, host) => {
    expect(isSameOrigin(origin, host)).toBe(false);
  });

  it.each(['null', 'not a url', 'https://evil.example'])(
    'is answered 403 when it is %s, never an error',
    async (origin) => {
      withCsrf();
      bff.header('host', 'localhost:3000');
      bff.header('origin', origin);
      const { status, json } = await invoke(saveDisplayPreferences, {
        method: 'POST',
        body: { sidebarCollapsed: true },
      });
      expect(status).toBe(403);
      expect(json?.error?.code).toBe('CSRF_FAILED');
      expect(bff.setCookies).toEqual([]);
    },
  );
});

describe('GET /api/csrf', () => {
  it('answers the token proxy.ts forwards (a first visit has no cookie yet)', async () => {
    bff.header(CSRF_FORWARD_HEADER, 'issued.now');
    const { status, json } = await invoke(csrfToken);
    expect(status).toBe(200);
    expect(json?.data).toEqual({ token: 'issued.now' });
  });

  it('answers the cookie’s token otherwise, and nothing that is not ours', async () => {
    withCsrf();
    expect((await invoke(csrfToken)).status).toBe(200);
    bff.reset();
    bff.cookie('appcore.csrf', 'planted.value');
    expect((await invoke(csrfToken)).status).toBe(503);
  });
});

describe('POST /api/ui-preferences', () => {
  it('keeps the choices in cookies page scripts cannot read', async () => {
    withCsrf();
    const { status } = await invoke(saveDisplayPreferences, {
      method: 'POST',
      body: { colorMode: 'dark', sidebarCollapsed: true },
    });
    expect(status).toBe(200);
    expect(bff.setCookies.map((c) => c.name)).toHaveLength(2);
    for (const cookie of bff.setCookies) {
      expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    }
  });

  it('refuses anything else', async () => {
    withCsrf();
    for (const body of [{ colorMode: 'neon' }, { theme: 'dark' }, { sidebarCollapsed: 'yes' }]) {
      const { status } = await invoke(saveDisplayPreferences, { method: 'POST', body });
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(500);
    }
    expect(bff.setCookies).toEqual([]);
  });
});
