import { inlineImageProblem, type UploadKind } from '#core/domain/uploads.js';

/**
 * Images stored inline, as a base64 `data:` URI.
 *
 * The alternative — writing uploads to disk and serving them back by URL —
 * needs a file store to back up, a persistent volume that survives a release,
 * and a route to serve from. Inlining keeps the image in the row that owns it
 * and costs one thing instead: a size cap, which is what the callers here set.
 *
 * Base64 specifically, never a raw `data:image/svg+xml,<svg …>`: a plain-text
 * SVG carries markup, which every request body is checked for. The content must
 * be what the type says, and an SVG must be a plain drawing: no scripts, links
 * or references outside the file.
 */

const KINDS: readonly UploadKind[] = ['png', 'jpeg', 'webp'];

/** True when the value is an inline image rather than some other stored form. */
export function isInlineImage(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith('data:');
}

/** A byte cap expressed for the stored string: base64 costs a third more, plus the prefix. */
export function inlineImageUriLength(bytes: number): number {
  return Math.ceil((bytes * 4) / 3) + 64;
}

/** Why a value is not an inline image we would keep, or null when it is. */
export function inlineImageIssue(value: string, maxBytes: number): string | null {
  return inlineImageProblem(value, { kinds: KINDS, svg: true, maxBytes });
}
