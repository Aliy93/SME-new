import { describe, expect, it } from 'vitest';
import { contrastRatio, DARK_TEXT, LIGHT_TEXT, luminance, MIN_CONTRAST, textOn } from './colour';

describe('lender colours', () => {
  it('measures luminance the WCAG way, for #RRGGBB only', () => {
    expect(luminance('#000000')).toBe(0);
    expect(luminance('#FFFFFF')).toBe(1);
    expect(luminance('#fff')).toBeNull();
    expect(luminance('gold')).toBeNull();
  });

  it('gives the contrast ratio between two colours, either way round', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#E0A70B', '#E0A70B')).toBe(1);
  });

  it('puts dark text on light lender colours and white text on dark ones', () => {
    expect(textOn('#E0A70B')).toBe(DARK_TEXT); // the default lender gold
    expect(textOn('#1F3A5F')).toBe(LIGHT_TEXT);
    for (const colour of ['#E0A70B', '#1F3A5F', '#0A6B5B', '#FFFFFF', '#000000']) {
      expect(contrastRatio(colour, textOn(colour)), colour).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });

  it('cannot make every colour readable: the lender form warns about these', () => {
    // A mid grey misses WCAG AA with dark and with white text alike.
    expect(contrastRatio('#777777', textOn('#777777'))).toBeLessThan(MIN_CONTRAST);
  });
});
