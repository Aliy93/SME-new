import { currentCall } from './call-context.js';

/**
 * Who sent this, as far as it can be trusted.
 *
 * The browser never reaches the backend: the BFF does, with a signed service
 * identity, and it forwards the client address and user agent in signed
 * headers. AppCore's middleware has already verified those; this reads them.
 */

/** The client address to record and to rate-limit on. */
export function clientAddress(_headers?: Headers): string | null {
  return currentCall()?.ipAddress ?? null;
}

/** A stable rate-limit key for an unauthenticated caller. */
export function addressKey(_headers?: Headers): string {
  return clientAddress() ?? 'shared:unknown-address';
}
