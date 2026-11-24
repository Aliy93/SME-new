/**
 * Super-app tokens as they arrive from the webview and the payment gateway.
 * Nothing is authorised on what is read here: the token is validated by the
 * super app, and a callback by its signature.
 */

/** The super app sometimes wraps the token in its own JSON envelope. */
export function unwrapSuperAppToken(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('{')) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as { token?: unknown; accessToken?: unknown } | null;
    const inner = parsed?.token ?? parsed?.accessToken;
    if (typeof inner === 'string' && inner) return inner;
  } catch {
    // fall through to the pattern match
  }
  return /"token"\s*:\s*"([^"]+)"/.exec(trimmed)?.[1] ?? trimmed;
}

function decodeBase64Url(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Reads (without verifying) the claims of a super-app JWT. */
export function readTokenClaims(token: string | null | undefined): Record<string, unknown> | null {
  const bare = unwrapSuperAppToken(token);
  const segment = bare?.split('.')[1];
  if (!segment) return null;
  try {
    const claims: unknown = JSON.parse(decodeBase64Url(segment));
    return claims && typeof claims === 'object' ? (claims as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
