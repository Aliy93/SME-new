/**
 * Limits on what a PDF can make a reviewer's browser draw. A PDF states its
 * own page sizes and image sizes, so a crafted one can claim a page of a
 * million points or an image of billions of pixels: drawn as stated, that
 * freezes or crashes the tab. These keep every drawing bounded.
 */

/** Pages drawn at most: a longer file is downloaded for the rest. */
export const MAX_PDF_PAGES = 20;

/** Pixels an image inside a PDF may have; larger ones are left out (pdf.js `maxImageSize`). */
export const MAX_PDF_IMAGE_PIXELS = 50_000_000;

/** A drawn page's canvas: at most 4096 × 4096 pixels' worth, no side over 8192. */
export const MAX_CANVAS_PIXELS = 4096 * 4096;
export const MAX_CANVAS_SIDE = 8192;

/**
 * The scale to draw a page at: wide enough to fill `fitWidth` CSS pixels at
 * the screen's `ratio`, but never past the canvas limits. Null for a page with
 * no usable size, which is then not drawn.
 */
export function pageScale(
  page: { width: number; height: number },
  fitWidth: number,
  ratio: number,
): number | null {
  const { width, height } = page;
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return null;
  const scale = Math.min(
    (fitWidth / width) * ratio,
    MAX_CANVAS_SIDE / width,
    MAX_CANVAS_SIDE / height,
    Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
  );
  return scale > 0 && Number.isFinite(scale) ? scale : null;
}
