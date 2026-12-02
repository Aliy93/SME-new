import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { ExternalApiClient } from '#core/application/ports/external-api.port.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { describeExternalFailure } from '#core/infrastructure/external-api/http-external-api.client.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { SuperApp } from '../application/ports/super-app.port.js';

const NOT_VERIFIED = 'Your super app session could not be verified. Please reopen the app.';

/** Token validation against the super app (TOKEN_VALIDATION_API_URL). */
@Injectable()
export class HttpSuperAppAdapter implements SuperApp {
  private readonly logger = new Logger('SuperApp');
  private readonly client: ExternalApiClient | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig, factory: ExternalApiClientFactory) {
    const url = config.lending.superApp.tokenValidationUrl;
    this.client = url
      ? factory.create({
          name: 'super-app-token',
          baseUrl: url,
          timeoutMs: 15_000,
          retry: { maxAttempts: 1 },
        })
      : null;
  }

  get configured(): boolean {
    return this.client !== null;
  }

  async validateToken(authorization: string): Promise<{ phone: string }> {
    if (!this.client) throw new ApiError(503, 'Sign-in through the super app is not configured.');
    if (!authorization.startsWith('Bearer ') || authorization.length < 16) {
      throw new ApiError(400, 'Super app token is missing or malformed.');
    }
    let body: { phone?: unknown } | null;
    try {
      const response = await this.client.request<{ phone?: unknown } | null>({
        method: 'GET',
        path: '',
        headers: { authorization },
      });
      body = response.data && typeof response.data === 'object' ? response.data : null;
    } catch (error) {
      const failure = describeExternalFailure(error);
      if (failure.status === null) {
        this.logger.error({ code: failure.code }, 'Token validation service unreachable');
        throw new ApiError(502, 'Could not verify your session. Please try again.');
      }
      this.logger.warn({ status: failure.status }, 'Token validation refused');
      throw new ApiError(401, NOT_VERIFIED);
    }
    const phone = body?.phone;
    if (typeof phone !== 'string' && typeof phone !== 'number') throw new ApiError(401, NOT_VERIFIED);
    return { phone: String(phone) };
  }

  async acceptsToken(authorization: string): Promise<boolean> {
    if (!this.client || !authorization.startsWith('Bearer ') || authorization.length < 16) return false;
    try {
      await this.client.request({ method: 'GET', path: '', headers: { authorization } });
      return true;
    } catch (error) {
      const failure = describeExternalFailure(error);
      this.logger.warn({ status: failure.status, code: failure.code }, 'Token not accepted');
      return false;
    }
  }
}
