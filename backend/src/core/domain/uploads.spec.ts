import { describe, expect, it } from 'vitest';
import {
  cleanBaseName,
  decodeBase64,
  hasActiveExtension,
  inlineImageProblem,
  isInertSvg,
  parseDataUri,
  safeUploadName,
  sniffUpload,
} from './uploads.js';

const bytes = (...b: number[]) => Uint8Array.from([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
const text = (s: string) => new TextEncoder().encode(s);

describe('what a file is', () => {
  it('comes from its first bytes', () => {
    expect(sniffUpload(text('%PDF-1.7\n'))).toBe('pdf');
    expect(sniffUpload(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(sniffUpload(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png');
    expect(sniffUpload(text('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('webp');
  });

  it('is unknown for anything else', () => {
    for (const s of ['', '%PD', '<?php echo 1;', '<html>', 'PK\u0003\u0004', 'MZ', '#!/bin/sh', 'RIFF0000WAVE']) {
      expect(sniffUpload(text(s)), s).toBeNull();
    }
  });
});

describe('file names', () => {
  it.each([
    'invoice.php.jpg',
    'invoice.PHP.jpg',
    'page.html',
    'run.exe',
    'a.b.c.jsp.pdf',
    'x.svg',
    'C:\\fake\\evil.aspx.png',
    '../../shell.sh.pdf',
    'trick.php .jpg',
  ])('refuses %s', (name) => expect(hasActiveExtension(name)).toBe(true));

  it.each(['scan.pdf', 'photo.v2.jpeg', 'IMG_2026.11.25.jpg', '1000012345', 'ደብተር.pdf', 'php.pdf', ''])(
    'accepts %s',
    (name) => expect(hasActiveExtension(name)).toBe(false),
  );

  it('are kept without paths, control characters or extra dots, ending in what the file is', () => {
    expect(safeUploadName('C:\\Users\\a\\photo.v2.jpeg', 'jpeg')).toBe('photo_v2.jpg');
    expect(safeUploadName('../../etc/passwd', 'pdf')).toBe('passwd.pdf');
    expect(safeUploadName('receipt.png', 'pdf')).toBe('receipt.pdf');
    expect(safeUploadName('1000012345', 'png')).toBe('1000012345.png');
    expect(safeUploadName('', 'png')).toBe('document.png');
    expect(safeUploadName('...', 'png')).toBe('document.png');
    expect(safeUploadName('a"\r\nSet-Cookie: x=1.pdf', 'pdf')).not.toMatch(/[\r\n":]/);
    expect(safeUploadName('x'.repeat(500), 'pdf').length).toBeLessThanOrEqual(120);
    expect(cleanBaseName('march.list.v3.xlsx')).toBe('march_list_v3.xlsx');
  });
});

describe('data URIs', () => {
  it('are read strictly', () => {
    expect(parseDataUri('data:image/png;base64,AAAA')).toMatchObject({ mime: 'image/png' });
    for (const bad of [
      'data:image/png;base64,',
      'data:image/png;base64,A',
      'data:image/png;base64,AAAA\nAAAA',
      'data:image/png;base64,AA*A',
      'data:image/png,AAAA',
      'data:image/png;charset=utf-8;base64,AAAA',
      'https://example.com/x.png',
    ]) {
      expect(parseDataUri(bad), bad).toBeNull();
    }
    expect(decodeBase64('AAA')).toBeNull();
  });

  it('say what they accept when they refuse', () => {
    expect(inlineImageProblem('x', { kinds: ['png', 'jpeg'], maxBytes: 102_400 })).toBe(
      'Upload a PNG or JPEG image under 100 KB.',
    );
    expect(inlineImageProblem('x', { kinds: ['png'], svg: true, maxBytes: 1024 })).toBe(
      'Upload a PNG or SVG image under 1 KB.',
    );
  });

  it('take an SVG only where SVG is allowed', () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    expect(inlineImageProblem(svg, { kinds: ['png'], svg: true, maxBytes: 1024 })).toBeNull();
    expect(inlineImageProblem(svg, { kinds: ['png'], maxBytes: 1024 })).toEqual(expect.any(String));
  });
});

describe('an inert SVG', () => {
  it('is UTF-8 text holding an <svg>', () => {
    expect(isInertSvg(text('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><path d="M0 0"/></svg>'))).toBe(true);
    expect(isInertSvg(text('hello'))).toBe(false);
    // UTF-16, where the patterns would see nothing
    expect(isInertSvg(Buffer.from('<svg><script>1</script></svg>', 'utf16le'))).toBe(false);
    expect(isInertSvg(Uint8Array.from([0xff, 0xfe, 0x3c]))).toBe(false);
  });

  it.each([
    '<svg><svg:script>1</svg:script></svg>',
    '<svg><SCRIPT>1</SCRIPT></svg>',
    '<svg ONLOAD = "x"/>',
    '<svg><a xlink:href="javascript:alert(1)">x</a></svg>',
    "<svg><use href='//evil.example/x#a'/></svg>",
    '<svg><image href=https://evil.example/x.png /></svg>',
    '<svg><image href="data:text/html;base64,AAAA"/></svg>',
    '<svg><animate attributeName="href" values="x"/></svg>',
    '<svg><animateTransform/></svg>',
    "<svg><style>a{background:url('https://evil.example')}</style></svg>",
    '<?xml-stylesheet href="x.css"?><svg/>',
  ])('is not %s', (markup) => expect(isInertSvg(text(markup))).toBe(false));
});
