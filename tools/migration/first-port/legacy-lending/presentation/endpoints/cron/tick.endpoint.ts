import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import { jsonError, tooManyRequests } from '#modules/lending/presentation/http/api.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import { addressKey } from '#modules/lending/presentation/http/request-context.js';
import { optionalSecret, secretsMatch } from '#modules/lending/infrastructure/secrets.js';
import { runMaintenance } from '#modules/lending/application/maintenance.js';

/**
 * Scheduled maintenance. `curl -X POST -H "x-cron-secret: $CRON_SECRET" …/api/cron/tick`
 * The secret is compared in constant time; with no CRON_SECRET configured the
 * endpoint is closed.
 */
export async function POST(req: EndpointRequest) {
  const limit = consumeRateLimit('cronTick', addressKey(req.headers));
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  let secret: string | null;
  try {
    secret = optionalSecret('CRON_SECRET', { minLength: 24 });
  } catch {
    secret = null;
  }
  if (!secret || !secretsMatch(req.headers.get('x-cron-secret'), secret)) {
    return jsonError('Forbidden', 403);
  }

  try {
    const summary = await runMaintenance();
    return EndpointResponse.json(summary);
  } catch (error) {
    console.error('[cron] maintenance failed', error);
    return jsonError('Maintenance failed; see the server log.', 500);
  }
}
