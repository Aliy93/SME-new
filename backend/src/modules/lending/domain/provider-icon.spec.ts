import { describe, expect, it } from 'vitest';
import { findMarkupField } from '#core/domain/plain-text.js';
import { providerIconIssue, MAX_PROVIDER_ICON_BYTES } from './provider-icon.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (bytes: number) =>
  `data:image/png;base64,${Buffer.concat([PNG, Buffer.alloc(Math.max(0, bytes - PNG.length), 7)]).toString('base64')}`;
const svg = (markup: string) => `data:image/svg+xml;base64,${Buffer.from(markup).toString('base64')}`;

describe('providerIconIssue', () => {
  it('accepts the curated names and small base64 uploads', () => {
    expect(providerIconIssue('Landmark')).toBeNull();
    expect(providerIconIssue('PiggyBank')).toBeNull();
    expect(providerIconIssue(png(2048))).toBeNull();
    expect(providerIconIssue(svg('<svg/>'))).toBeNull();
  });

  it('refuses names outside the list', () => {
    expect(providerIconIssue('Skull')).toEqual(expect.any(String));
    expect(providerIconIssue('')).toEqual(expect.any(String));
  });

  it('refuses an upload over the size cap', () => {
    expect(providerIconIssue(png(MAX_PROVIDER_ICON_BYTES))).toBeNull();
    expect(providerIconIssue(png(MAX_PROVIDER_ICON_BYTES + 1024))).toEqual(expect.any(String));
  });

  it('refuses anything that is not a base64 image', () => {
    // Plain-text SVG carries markup; only the base64 form is stored.
    expect(providerIconIssue('data:image/svg+xml,<svg onload="alert(1)"/>')).toEqual(expect.any(String));
    expect(providerIconIssue('data:text/html;base64,PHNjcmlwdD4=')).toEqual(expect.any(String));
    expect(providerIconIssue('https://example.com/logo.png')).toEqual(expect.any(String));
    expect(providerIconIssue('javascript:alert(1)')).toEqual(expect.any(String));
  });

  it('refuses content that is not what its type says', () => {
    const disguised = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    expect(providerIconIssue(`data:image/png;base64,${disguised}`)).toMatch(/does not match/);
    expect(providerIconIssue(png(64).replace('image/png', 'image/jpeg'))).toMatch(/does not match/);
  });

  it.each([
    '<svg><script>alert(1)</script></svg>',
    '<svg onload="alert(1)"/>',
    '<svg><a href="https://evil.example">x</a></svg>',
    '<svg><use href="https://evil.example/x.svg#a"/></svg>',
    '<svg><foreignObject><iframe/></foreignObject></svg>',
    '<svg><style>@import "https://evil.example/x.css"</style></svg>',
    '<svg><rect fill="url(https://evil.example/a)"/></svg>',
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>',
    '<svg><set attributeName="href" to="x"/></svg>',
  ])('refuses an SVG that does more than draw: %s', (markup) => {
    expect(providerIconIssue(svg(markup))).toMatch(/active content/);
  });

  it('keeps an SVG that only draws, with references inside the file', () => {
    expect(
      providerIconIssue(svg('<svg><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>')),
    ).toBeNull();
  });

  it('never trips the markup guard for an accepted upload', () => {
    expect(findMarkupField({ icon: png(4096) })).toBeNull();
  });
});
