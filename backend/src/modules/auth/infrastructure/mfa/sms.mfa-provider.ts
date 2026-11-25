import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { SMS_GATEWAY, type SmsGateway } from '#core/application/ports/sms.port.js';
import { AuthenticationError, ExternalServiceError } from '#core/domain/errors/app-error.js';
import { ErrorCode } from '#core/domain/errors/error-codes.js';
import type { User } from '#modules/users/domain/user.entity.js';
import type {
  MfaChallenge,
  MfaInitiation,
  MfaProvider,
} from '#modules/auth/application/ports/auth.ports.js';

const mask = (phone: string): string => `••••${phone.slice(-4)}`;
const hash = (code: string, challengeId: string): string =>
  createHash('sha256').update(`${challengeId}:${code}`).digest('hex');

/**
 * One-time code delivered by SMS; only a hash of the code is kept in the
 * challenge and the code is written to no log. Without an SMS provider
 * (SMS_API_URL) the factor is refused: it never falls back to showing the code.
 */
@Injectable()
export class SmsMfaProvider implements MfaProvider {
  readonly method = 'SMS' as const;

  private readonly logger = new Logger('SmsMfa');

  constructor(@Inject(SMS_GATEWAY) private readonly gateway: SmsGateway) {}

  async initiate(user: User, challengeId: string): Promise<MfaInitiation> {
    if (!user.phoneNumber || !this.gateway.configured) {
      this.logger.error(
        { userId: user.id, phone: Boolean(user.phoneNumber), gateway: this.gateway.configured },
        'SMS code not sent: the user has no phone number or no SMS provider is configured',
      );
      throw new AuthenticationError(ErrorCode.AUTH_MFA_METHOD_UNSUPPORTED);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const sent = await this.gateway.send(
      user.phoneNumber,
      `Your NIB verification code is ${code}. It expires in 5 minutes. Do not share it.`,
    );
    if (!sent.ok) {
      this.logger.error({ userId: user.id }, 'SMS code not sent: the SMS provider did not accept it');
      throw new ExternalServiceError(ErrorCode.EXTERNAL_SERVICE_UNAVAILABLE, 'sms');
    }
    return {
      deliveryHint: `Code sent by SMS to ${mask(user.phoneNumber)}`,
      state: { codeHash: hash(code, challengeId) },
    };
  }

  verify(_user: User, code: string, challenge: MfaChallenge): Promise<boolean> {
    const expected = challenge.state?.['codeHash'];
    if (!expected || !/^\d{6}$/.test(code.trim())) return Promise.resolve(false);
    const actual = hash(code.trim(), challenge.id);
    return Promise.resolve(timingSafeEqual(Buffer.from(expected), Buffer.from(actual)));
  }
}
