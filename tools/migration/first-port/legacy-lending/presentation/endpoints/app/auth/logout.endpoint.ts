import { issueBorrowerSession } from '#modules/lending/presentation/http/call-context.js';
import { EndpointResponse } from '#modules/lending/presentation/http/endpoint.js';

/** Ends the borrower session: the BFF drops its cookie. */
export function POST() {
  issueBorrowerSession(null);
  return EndpointResponse.json({ ok: true });
}
