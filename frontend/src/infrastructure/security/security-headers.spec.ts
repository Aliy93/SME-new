import { describe, expect, it } from 'vitest';
import { buildCsp } from './security-headers';

/** The policy as directive → sources. */
const directives = (csp: string) =>
  new Map(
    csp.split('; ').map((part) => {
      const [name, ...sources] = part.split(' ');
      return [name!, sources] as const;
    }),
  );

describe('Content-Security-Policy', () => {
  const production = directives(buildCsp('n0nce', false));

  it('runs only scripts carrying the request nonce in production', () => {
    expect(production.get('script-src')).toEqual(["'self'", "'nonce-n0nce'", "'strict-dynamic'"]);
  });

  it('needs the nonce for <style> elements and never allows inline ones in production', () => {
    const styles = production.get('style-src')!;
    expect(styles).toContain("'nonce-n0nce'");
    expect(styles).not.toContain("'unsafe-inline'");
    expect(production.get('style-src-elem')).toBeUndefined();
    // style="" attributes only: React renders them on the server, they run no code.
    expect(production.get('style-src-attr')).toEqual(["'unsafe-inline'"]);
  });

  it('has no unsafe-eval and no wildcard sources in production', () => {
    for (const [name, sources] of production) {
      expect(sources, name).not.toContain("'unsafe-eval'");
      expect(
        sources.filter((s) => s === '*' || s.includes('*')),
        name,
      ).toEqual([]);
    }
  });

  it('locks down objects, base URLs, framing and form targets', () => {
    expect(production.get('object-src')).toEqual(["'none'"]);
    expect(production.get('base-uri')).toEqual(["'self'"]);
    expect(production.get('frame-ancestors')).toEqual(["'none'"]);
    expect(production.get('form-action')).toEqual(["'self'"]);
    expect(production.has('upgrade-insecure-requests')).toBe(true);
  });

  it('relaxes styles and eval for the development server only', () => {
    const dev = directives(buildCsp('n0nce', true));
    expect(dev.get('style-src')).toContain("'unsafe-inline'");
    expect(dev.get('style-src')).not.toContain("'nonce-n0nce'");
    expect(dev.get('script-src')).toContain("'unsafe-eval'");
    expect(dev.has('style-src-attr')).toBe(false);
  });
});
