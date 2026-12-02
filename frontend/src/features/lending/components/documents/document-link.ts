/**
 * A borrower document opened from an application or a borrower carries that
 * page along (`?from=`), so the document's back arrow returns there instead of
 * to the Documents list. Only these pages are taken, so the parameter cannot
 * send a reviewer anywhere else.
 */
const ORIGINS = [
  { pattern: /^\/admin\/applications\/[\w-]+$/, label: 'backToApplication' },
  { pattern: /^\/admin\/borrowers\/[\w-]+$/, label: 'backToBorrower' },
] as const;

export type DocumentOrigin = { href: string; label: (typeof ORIGINS)[number]['label'] };

/** The document's page, remembering the page it was opened from. */
export function documentHref(documentId: string, from?: string | null): string {
  const path = `/admin/documents/${encodeURIComponent(documentId)}`;
  return from ? `${path}?from=${encodeURIComponent(from)}` : path;
}

/** The page a document was opened from, when it is one the back arrow may return to. */
export function documentOrigin(from: string | null): DocumentOrigin | null {
  if (!from) return null;
  const origin = ORIGINS.find((o) => o.pattern.test(from));
  return origin ? { href: from, label: origin.label } : null;
}
