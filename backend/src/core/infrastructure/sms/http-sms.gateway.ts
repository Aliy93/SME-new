import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { ExternalApiClient } from '#core/application/ports/external-api.port.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { describeExternalFailure } from '#core/infrastructure/external-api/http-external-api.client.js';
import { toLocalPhone } from '#core/domain/phone.js';
import type { SmsGateway, SmsResult } from '#core/application/ports/sms.port.js';

/**
 * The gateway answers 200 even when it has failed, so the status alone cannot
 * be believed. A rendered PHP diagnostic in the body is the one unambiguous
 * sign of that, and it is read as the failure it is.
 */
const PHP_DIAGNOSTIC = /<b>\s*(Warning|Fatal error|Parse error)\s*<\/b>|Fatal error:/i;

const flatten = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A provider's answer, without the message it may repeat back (a code must not reach a log). */
function withoutText(body: unknown, text: string): string {
  const answer = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  const quoted = JSON.stringify(text).slice(1, -1);
  return [text, quoted, encodeURIComponent(text)].reduce((a, t) => a.replaceAll(t, '[message]'), answer);
}

/**
 * The SMS provider (SMS_API_URL, or SMS_URL as the previous deployment named
 * it): a form post of `to` and `text`, with an optional bearer key. It does not
 * parse a JSON body and has no sender id or subject. Recipients leave here in
 * the local 0XXXXXXXXX form. Message text is never logged (one-time passwords
 * travel through here).
 */
@Injectable()
export class HttpSmsGateway implements SmsGateway {
  private readonly logger = new Logger('Sms');
  private readonly client: ExternalApiClient | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig, factory: ExternalApiClientFactory) {
    const { url, apiKey } = config.sms;
    this.client = url
      ? factory.create({
          name: 'sms',
          baseUrl: url,
          timeoutMs: 15_000,
          defaultHeaders: apiKey ? { authorization: `Bearer ${apiKey}` } : undefined,
          retry: { maxAttempts: 1 },
        })
      : null;
  }

  get configured(): boolean {
    return this.client !== null;
  }

  async send(recipient: string, body: string, subject?: string | null): Promise<SmsResult> {
    const to = toLocalPhone(recipient);
    // An SMS has no subject line: a subject set on a template opens the message.
    const trimmedSubject = subject?.trim();
    const text = trimmedSubject ? `${trimmedSubject}\n${body}` : body;

    if (!this.client) {
      this.logger.error({ to }, 'SMS not sent: SMS_API_URL is unset');
      return { ok: false, error: 'No SMS provider is configured (SMS_API_URL is unset).' };
    }
    try {
      const response = await this.client.request<unknown>({
        method: 'POST',
        path: '',
        form: { to, text },
      });
      const answer = withoutText(response.data, text);
      this.logger.log(
        { to, textChars: text.length, status: response.status, answer: answer.slice(0, 500) },
        'SMS provider answered',
      );
      if (PHP_DIAGNOSTIC.test(answer)) {
        return {
          ok: false,
          error: `Provider answered ${response.status} but reported an error: ${flatten(answer).slice(0, 300)}`,
        };
      }
      return { ok: true };
    } catch (error) {
      const failure = describeExternalFailure(error);
      if (failure.status !== null) {
        const answer = withoutText(failure.body, text);
        return { ok: false, error: `Provider responded ${failure.status}: ${answer.slice(0, 500)}` };
      }
      this.logger.error({ to, code: failure.code }, 'SMS transport error');
      return { ok: false, error: failure.message || 'Unknown transport error' };
    }
  }
}
