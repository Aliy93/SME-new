/**
 * Text on a lender's colour (the borrower app's credit card, the console's
 * lender preview): dark or white, whichever reads better, by WCAG contrast.
 */

/** WCAG relative luminance of a #RRGGBB colour (0 black … 1 white); null for anything else. */
export function luminance(hex: string): number | null {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return null;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio between two #RRGGBB colours (1 … 21). */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a) ?? 0;
  const lb = luminance(b) ?? 0;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export const DARK_TEXT = '#1A1A1A';
export const LIGHT_TEXT = '#FFFFFF';

/** Dark or white text, whichever reads better on a lender's colour. */
export function textOn(hex: string): string {
  return contrastRatio(hex, DARK_TEXT) >= contrastRatio(hex, LIGHT_TEXT) ? DARK_TEXT : LIGHT_TEXT;
}

/** WCAG AA for normal text. */
export const MIN_CONTRAST = 4.5;
