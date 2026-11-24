import 'server-only';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { backend } from '@/infrastructure/api/backend';
import { logger } from '@/infrastructure/logging/logger';
import type { ApiData } from '@/shared/api';
import { isApiClientError } from '@/shared/errors/api-client-error';

/**
 * Lending endpoints for machines, not browsers:
 *
 *   POST /api/cron/tick           the scheduler   x-cron-secret       → /lending/cron/tick
 *   POST /api/payment/callback    the gateway     its own signature   → /lending/payment/callback
 *   POST /api/payment-callback    (the path the previous SME deployment registered)
 *
 * They are public to AppCore's session (no user is signed in) and carry no
 * CSRF token (no browser is involved); the backend endpoint checks the
 * caller's secret or signature. Their answers keep the shape those callers
 * were integrated against — the gateway reads `{ message }` and the status,
 * the scheduler reads the maintenance summary or `{ error }` — which is why
 * they are not built on the browser route factories.
 */

const MAX_BODY_BYTES = 1024 * 1024;
const noStore = (correlationId: string) => ({
  'x-correlation-id': correlationId,
  'cache-control': 'no-store',
});

async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text().catch(() => '');
  if (!text || text.length > MAX_BODY_BYTES) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function failure(error: unknown, correlationId: string): { status: number; message: string } {
  if (isApiClientError(error)) return { status: error.status || 500, message: error.message };
  logger.error(
    { correlationId, err: error instanceof Error ? error.message : String(error) },
    'Lending machine route failed',
  );
  return { status: 500, message: 'Unexpected error.' };
}

/** Scheduled maintenance (accrual, expiry, retries, reminders). */
export async function publicCronTickRoute(req: Request): Promise<NextResponse> {
  const correlationId = (await headers()).get('x-correlation-id') ?? crypto.randomUUID();
  const secret = req.headers.get('x-cron-secret');
  try {
    const result = await backend().post<ApiData<'POST /lending/cron/tick'>>(
      '/lending/cron/tick',
      undefined,
      { headers: secret ? { 'x-cron-secret': secret } : {}, timeoutMs: 300_000, retries: 0 },
    );
    return NextResponse.json(result.data, { status: 200, headers: noStore(correlationId) });
  } catch (error) {
    const { status, message } = failure(error, correlationId);
    return NextResponse.json({ error: message }, { status, headers: noStore(correlationId) });
  }
}

/** Super-app payment gateway callback: answered with the status and message the backend decided. */
export async function publicPaymentCallbackRoute(req: Request): Promise<NextResponse> {
  const correlationId = (await headers()).get('x-correlation-id') ?? crypto.randomUUID();
  const authorization = req.headers.get('authorization');
  try {
    const result = await backend().post<ApiData<'POST /lending/payment/callback'>>(
      '/lending/payment/callback',
      await jsonBody(req),
      {
        headers: authorization ? { 'x-lending-authorization': authorization.slice(0, 8000) } : {},
        timeoutMs: 60_000,
        retries: 0,
      },
    );
    return NextResponse.json(
      { message: result.data.message },
      { status: result.data.httpStatus, headers: noStore(correlationId) },
    );
  } catch (error) {
    const { status, message } = failure(error, correlationId);
    return NextResponse.json({ message }, { status, headers: noStore(correlationId) });
  }
}
