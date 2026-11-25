import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { PasswordBreachCheck } from '../application/password-breach.port.js';

const TIMEOUT_MS = 3_000;

/**
 * The "range" lookup of Have I Been Pwned (or a mirror of its lists): the first
 * five characters of the password's SHA-1 are sent, and the rest is compared
 * here against the few hundred suffixes that come back. The password and its
 * full hash never leave this process, nothing is sent about the person, and
 * neither the prefix nor the answer is logged.
 */
@Injectable()
export class RangePasswordBreachCheck implements PasswordBreachCheck {
  private readonly logger = new Logger('PasswordBreachCheck');
  private readonly url: string | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    const url = config.securityPolicy.passwordBreachUrl;
    this.url = url && !url.endsWith('/') ? `${url}/` : url;
  }

  async isBreached(password: string): Promise<boolean> {
    if (!this.url) return false;
    const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
    try {
      const res = await fetch(this.url + sha1.slice(0, 5), {
        headers: { 'add-padding': 'true' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      return occursIn(await res.text(), sha1.slice(5));
    } catch (error) {
      this.logger.warn(
        { reason: error instanceof Error ? error.name : 'unknown' },
        'Breached-password lookup unavailable; the password was accepted on the local rules',
      );
      return false;
    }
  }
}

/** "SUFFIX:COUNT" lines; padding lines carry a count of 0. */
function occursIn(list: string, suffix: string): boolean {
  return list.split(/\r?\n/).some((line) => {
    const [candidate, count] = line.split(':');
    return candidate?.trim().toUpperCase() === suffix && Number(count) > 0;
  });
}
