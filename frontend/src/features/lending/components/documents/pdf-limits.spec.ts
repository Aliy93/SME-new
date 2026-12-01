import { describe, expect, it } from 'vitest';
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE, pageScale } from './pdf-limits';

const A4 = { width: 595, height: 842 };

describe('the scale a PDF page is drawn at', () => {
  it('fills the width for an ordinary page', () => {
    expect(pageScale(A4, 800, 2)).toBeCloseTo((800 / 595) * 2);
  });

  it('stays within the canvas limits for a page claiming an absurd size', () => {
    for (const page of [
      { width: 1_000_000, height: 1_000_000 },
      { width: 10, height: 5_000_000 },
      { width: 595, height: 842 * 200 },
    ]) {
      const scale = pageScale(page, 800, 2)!;
      expect(page.width * scale).toBeLessThanOrEqual(MAX_CANVAS_SIDE + 1e-6);
      expect(page.height * scale).toBeLessThanOrEqual(MAX_CANVAS_SIDE + 1e-6);
      expect(page.width * scale * page.height * scale).toBeLessThanOrEqual(
        MAX_CANVAS_PIXELS + 1e-3,
      );
    }
  });

  it('draws nothing for a page with no usable size', () => {
    expect(pageScale({ width: 0, height: 842 }, 800, 2)).toBeNull();
    expect(pageScale({ width: Number.NaN, height: 842 }, 800, 2)).toBeNull();
    expect(pageScale({ width: Infinity, height: 842 }, 800, 2)).toBeNull();
  });
});
