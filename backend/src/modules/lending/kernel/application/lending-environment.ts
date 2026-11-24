import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';

/**
 * What the deployment allows, read from the typed configuration. The
 * development switches each remove a control that exists because real money
 * moves, so they are hard-off in production whatever the environment says.
 */
@Injectable()
export class LendingEnvironment {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get testLoginEnabled(): boolean {
    return this.config.lending.dev.testLogin;
  }

  get coreBankingSimulated(): boolean {
    return this.config.lending.dev.simulateCoreBanking;
  }

  get cronSecret(): string | null {
    return this.config.lending.cronSecret;
  }

  get maintenance(): AppConfig['lending']['maintenance'] {
    return this.config.lending.maintenance;
  }

  /** Warnings for the dashboard, so nobody mistakes a test deployment for a live one. */
  activeDevSwitches(): string[] {
    const { dev, calendar, gateway } = this.config.lending;
    const out: string[] = [];
    if (dev.testLogin) out.push('Test sign-in is enabled (ALLOW_TEST_LOGIN).');
    if (dev.simulateCoreBanking) {
      out.push('Core banking is simulated (CBS_SIMULATE) — no real money moves.');
    }
    if (calendar.dateOverride) {
      out.push(
        `The business date is pinned to ${calendar.dateOverride} (BUSINESS_DATE_OVERRIDE).`,
      );
    }
    // Allowed in production (it exists to confirm a live gateway's signature
    // format), so it is the one switch that must be loud everywhere.
    if (!gateway.strictCallbacks) {
      out.push(
        'Unsigned payment callbacks are accepted (PAYMENT_CALLBACK_STRICT=false). Turn this off once the gateway signature is confirmed.',
      );
    }
    return out;
  }
}
