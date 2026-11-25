'use client';

import { createContext, useContext, type ReactNode } from 'react';

/**
 * The request's Content-Security-Policy nonce (set by proxy.ts, read by the
 * root layout). Production allows a <style> element only with it.
 *
 * Elements created in the browser get it on creation (see
 * shared/lib/style-nonce.ts); a <style> rendered on the server, or written into
 * a new window, passes `useCspNonce()` itself.
 */
const CspNonceContext = createContext<string | undefined>(undefined);

export function CspNonceProvider({
  nonce,
  children,
}: Readonly<{ nonce: string | undefined; children: ReactNode }>) {
  return <CspNonceContext.Provider value={nonce}>{children}</CspNonceContext.Provider>;
}

export function useCspNonce(): string | undefined {
  return useContext(CspNonceContext);
}
