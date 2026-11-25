import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { safeRedirect } from '@/shared/lib/safe-redirect';
import { bff, invoke, signedIn, withCsrf } from '@/testing/bff';

/*
 * The browser side of the security regression pack
 * (docs/security/security-regression.md), one block per finding. The API side
 * is backend/test/security.e2e-spec.ts. `npm run test:security` runs it alone.
 */

vi.mock('server-only', () => ({}));
vi.mock('@/infrastructure/logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn() },
}));
vi.mock('next/headers', async () => (await import('@/testing/bff')).nextHeadersModule());
vi.mock('@/infrastructure/config/env', async () => (await import('@/testing/bff')).envModule());
vi.mock('@/infrastructure/api/backend', async () =>
  (await import('@/testing/bff')).backendModule(),
);

const { saveDisplayPreferences } =
  await import('@/features/profile/api/display-preferences.routes');
const { setLocale } = await import('@/features/localization/api/locale.routes');
const { borrowerLogout } = await import('@/features/lending/api/borrower-app.routes');
const { buildCsp, staticSecurityHeaders } =
  await import('@/infrastructure/security/security-headers');
const { CSRF_COOKIE, CSRF_HEADER, csrfCookieOptions, issueCsrfToken } =
  await import('@/infrastructure/security/csrf');

/** Every source file of the app, as text (specs and test helpers aside). */
const SRC = join(process.cwd(), 'src');
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}
const sources = walk(SRC)
  .map((file) => [`./${relative(SRC, file).replaceAll('\\', '/')}`, file] as const)
  .filter(([name]) => /\.tsx?$/.test(name) && !/\.spec\.tsx?$|^\.\/testing\/|^\.\/cli\//.test(name))
  .map(([name, file]) => [name, readFileSync(file, 'utf8')] as const);
const filesWith = (pattern: RegExp) =>
  sources.filter(([, text]) => pattern.test(text)).map(([file]) => file);

beforeEach(() => bff.reset());

describe('CSRF', () => {
  const change = (init: { csrf?: string; origin?: string; cookie?: boolean }) => {
    bff.reset();
    withCsrf();
    bff.header('host', 'localhost:3000');
    if (init.csrf !== undefined) bff.header(CSRF_HEADER, init.csrf);
    if (init.origin !== undefined) bff.header('origin', init.origin);
    if (init.cookie === false) bff.cookie(CSRF_COOKIE, '');
    return invoke(saveDisplayPreferences, { method: 'POST', body: { sidebarCollapsed: true } });
  };

  it('lets our own page through', async () => {
    expect((await change({ origin: 'http://localhost:3000' })).status).toBe(200);
  });

  it.each([
    ['no token', { csrf: '' }],
    ['a made-up token', { csrf: 'forged.token' }],
    ['a token signed with another secret', { csrf: issueCsrfToken('x'.repeat(48)) }],
    ['a valid token that is not the cookie’s', { csrf: issueCsrfToken('c'.repeat(48)) }],
    ['a token without its cookie', { cookie: false }],
    ['another site', { origin: 'https://evil.example' }],
    ['a sandboxed frame', { origin: 'null' }],
    ['a broken origin', { origin: 'http://' }],
  ])('refuses %s with 403', async (_name, init) => {
    const { status, json } = await change(init);
    expect(status).toBe(403);
    expect(json?.error?.code).toBe('CSRF_FAILED');
    expect(bff.setCookies).toEqual([]);
  });

  it('keeps the token out of reach of scripts, in an httpOnly, same-site cookie', () => {
    expect(csrfCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
    });
    expect(filesWith(/document\.cookie/)).toEqual([]);
  });

  it('protects borrower changes the same way', async () => {
    withCsrf();
    bff.header(CSRF_HEADER, 'forged');
    expect((await invoke(borrowerLogout, { method: 'POST' })).status).toBe(403);
  });
});

describe('SE-003 no tokens in the browser', () => {
  it('browser storage holds preferences only', () => {
    expect(filesWith(/localStorage|sessionStorage|indexedDB/).sort()).toEqual([
      './features/profile/components/account-notices.tsx', // dismissed notices
      './features/quick-search/recent.ts', // recent pages
      './shared/stores/table-prefs-store.ts', // table columns
    ]);
  });

  it('the sealed session never reaches client code', () => {
    const serverOnly = filesWith(/\baccessToken\b|\brefreshToken\b/).filter((file) =>
      /^\s*['"]use client['"]/.test(sources.find(([f]) => f === file)![1]),
    );
    expect(serverOnly).toEqual([]);
  });

  it('every cookie the app sets is httpOnly', async () => {
    await signedIn();
    await invoke(saveDisplayPreferences, {
      method: 'POST',
      body: { colorMode: 'dark', sidebarCollapsed: false },
    });
    await invoke(setLocale, { method: 'POST', body: { locale: 'am' } });
    expect(bff.setCookies.length).toBe(3);
    for (const cookie of bff.setCookies) expect(cookie).toMatchObject({ httpOnly: true });
    // Nowhere is one set readable on purpose.
    expect(filesWith(/httpOnly:\s*false/)).toEqual([]);
  });
});

describe('SE-011 headers', () => {
  const csp = buildCsp('n0nce', false);

  it('the content security policy allows our own code only', () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'nonce-n0nce' 'strict-dynamic'");
    expect(csp).toContain("style-src 'self' 'nonce-n0nce'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('https://');
    // 'unsafe-inline' only for style="" attributes, which cannot run code.
    expect(csp.split('; ').filter((d) => d.includes('unsafe-inline'))).toEqual([
      "style-src-attr 'unsafe-inline'",
    ]);
  });

  it('no page builds HTML from text except the two nonced start-up scripts', () => {
    expect(filesWith(/dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\(/)).toEqual([
      './app/layout.tsx',
    ]);
  });

  it('the fixed headers are all there', () => {
    const headers = new Map(staticSecurityHeaders(true).map((h) => [h.key, h.value]));
    expect(headers.get('X-Frame-Options')).toBe('DENY');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(headers.get('Strict-Transport-Security')).toMatch(/max-age=\d{8}/);
    expect(headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    expect(headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(headers.has('Referrer-Policy')).toBe(true);
    expect(headers.has('Permissions-Policy')).toBe(true);
  });
});

describe('the framework and its version', () => {
  it('are not announced', async () => {
    expect(readFileSync(join(process.cwd(), 'next.config.ts'), 'utf8')).toContain(
      'poweredByHeader: false',
    );
    const next = { version: '16.0.0', router: {} };
    vi.stubGlobal('window', { next });
    await import('./instrumentation-client');
    expect(next).toEqual({ router: {} });
    vi.unstubAllGlobals();
  });
});

describe('redirects', () => {
  it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)'])(
    'never leave the site: %s',
    (target) => {
      expect(safeRedirect(target)).not.toContain('evil');
      expect(safeRedirect(target)).not.toContain('javascript');
    },
  );
});
