import { describe, expect, it } from 'vitest';
import { hasHiddenExtension } from './file-names';

describe('hasHiddenExtension', () => {
  it.each(['invoice.php.jpg', 'a.HTML.pdf', 'x.y.exe.png', 'C:\\fake\\shell.sh.pdf'])(
    'finds %s',
    (name) => expect(hasHiddenExtension(name)).toBe(true),
  );

  it.each(['scan.pdf', 'photo.v2.jpeg', 'IMG_2026.11.25.jpg', '1000012345', 'logo.svg'])(
    'leaves %s',
    (name) => expect(hasHiddenExtension(name)).toBe(false),
  );
});
