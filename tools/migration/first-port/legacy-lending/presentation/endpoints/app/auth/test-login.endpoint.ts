import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  clientMeta,
  handle,
  jsonError,
  readJsonBody,
  tooManyRequests,
} from '#modules/lending/presentation/http/api.js';
import { openBorrowerSession } from '#modules/lending/application/borrower-connect.js';
import { issueBorrowerSession } from '#modules/lending/presentation/http/call-context.js';
import { isTestLoginEnabled } from '#modules/lending/infrastructure/dev-switches.js';
import { parseEthiopianMobile } from '#modules/lending/domain/format.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import { addressKey } from '#modules/lending/presentation/http/request-context.js';

/**
 * Opens a borrower session without a super-app token, for testing. Refused
 * unless ALLOW_TEST_LOGIN=true — and always refused in production. Repayments
 * from a test session never touch the gateway and are recorded as TEST.
 */
export async function POST(req: EndpointRequest) {
  if (!isTestLoginEnabled())
    return jsonError('Test sign-in is not enabled on this environment.', 403);

  const limit = consumeRateLimit('testLogin', addressKey(req.headers));
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const body = await readJsonBody<{ phone?: string; fullName?: string }>(req);
  if (body instanceof EndpointResponse) return body;

  return handle(async () => {
    const phone = parseEthiopianMobile(String(body.phone || ''));
    if (!phone)
      return jsonError('Enter an Ethiopian mobile number, such as 0911223344.', 400, {
        field: 'phone',
      });
    const result = await openBorrowerSession(phone, {
      superAppToken: '',
      isTest: true,
      fullName:
        String(body.fullName || '')
          .trim()
          .slice(0, 100) || null,
      ...clientMeta(req),
    });
    issueBorrowerSession(result.session);
    return { ok: true };
  });
}

export async function GET() {
  return EndpointResponse.json({ enabled: isTestLoginEnabled() });
}
