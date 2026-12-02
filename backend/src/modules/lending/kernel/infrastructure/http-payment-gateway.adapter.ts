import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { ExternalApiClient } from '#core/application/ports/external-api.port.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { describeExternalFailure } from '#core/infrastructure/external-api/http-external-api.client.js';
import { businessOffsetMinutes } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { readTokenClaims, unwrapSuperAppToken } from '#modules/lending/domain/super-app-token.js';
import type {
  CallbackSignatureResult,
  GatewayConfig,
  PaymentGateway,
} from '../application/ports/payment-gateway.port.js';
import { secretsMatch } from './timing-safe-secret.comparer.js';

export interface SignatureParams {
  accountNo: string;
  amount: string;
  callBackURL: string;
  companyName: string;
  key: string;
  token: string;
  transactionId: string;
  transactionTime: string;
}

/** Field order is part of the gateway contract: do not sort or reorder. */
export function signatureBaseString(params: SignatureParams): string {
  return [
    `accountNo=${params.accountNo}`,
    `amount=${params.amount}`,
    `callBackURL=${params.callBackURL}`,
    `companyName=${params.companyName}`,
    `Key=${params.key}`,
    `token=${params.token}`,
    `transactionId=${params.transactionId}`,
    `transactionTime=${params.transactionTime}`,
  ].join('&');
}

export function buildSignature(params: SignatureParams): string {
  return createHash('sha256').update(signatureBaseString(params), 'utf8').digest('hex');
}

const text = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';

/** An amount as written, and in the other common form ("1000" and "1000.00"). */
const amountForms = (value: unknown): string[] => {
  const written = text(value).trim();
  if (!written) return [];
  const n = Number(written);
  return Number.isFinite(n) ? [written, n.toFixed(2), String(n)] : [written];
};

/**
 * The super-app payment gateway (PAYMENT_*, or the NIB_PAYMENT_* names SME
 * used). Calls go through AppCore's external client; initiation is a POST and
 * is never retried.
 */
@Injectable()
export class HttpPaymentGatewayAdapter implements PaymentGateway {
  private readonly logger = new Logger('PaymentGateway');
  private readonly gateway: AppConfig['lending']['gateway'];
  private readonly client: ExternalApiClient | null;

  constructor(@Inject(APP_CONFIG) config: AppConfig, factory: ExternalApiClientFactory) {
    this.gateway = config.lending.gateway;
    this.client = this.gateway.paymentUrl
      ? factory.create({
          name: 'payment-gateway',
          baseUrl: this.gateway.paymentUrl,
          timeoutMs: 20_000,
          retry: { maxAttempts: 1 },
        })
      : null;
    if (!this.gateway.strictCallbacks) {
      this.logger.warn('PAYMENT_CALLBACK_STRICT=false: unsigned callbacks will be applied.');
    }
  }

  get strictCallbacks(): boolean {
    return this.gateway.strictCallbacks;
  }

  collectionAccountFor(providerAccountNo?: string | null): string | null {
    return providerAccountNo?.trim() || this.gateway.accountNo || null;
  }

  configFor(collectionAccountNo?: string | null): {
    config: GatewayConfig | null;
    missing: string[];
  } {
    const accountNo = this.collectionAccountFor(collectionAccountNo) ?? '';
    const { companyName, callbackUrl, paymentUrl, key } = this.gateway;
    const missing = [
      !accountNo && 'ACCOUNT_NO',
      !companyName && 'COMPANY_NAME',
      !callbackUrl && 'CALLBACK_URL',
      !paymentUrl && 'PAYMENT_URL',
      !key && 'PAYMENT_KEY',
    ].filter((v): v is string => Boolean(v));
    return {
      config: missing.length
        ? null
        : {
            accountNo,
            companyName: companyName!,
            callbackUrl: callbackUrl!,
            paymentUrl: paymentUrl!,
            key: key!,
          },
      missing,
    };
  }

  timestamp(now: Date = new Date()): string {
    const shifted = new Date(now.getTime() + businessOffsetMinutes() * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
      String(shifted.getUTCFullYear()) +
      pad(shifted.getUTCMonth() + 1) +
      pad(shifted.getUTCDate()) +
      pad(shifted.getUTCHours()) +
      pad(shifted.getUTCMinutes()) +
      pad(shifted.getUTCSeconds())
    );
  }

  async initiate(input: {
    config: GatewayConfig;
    transactionId: string;
    transactionTime: string;
    amount: string;
    superAppToken: string;
  }): Promise<{ paymentToken: string }> {
    const { config } = input;
    if (!this.client) throw new ApiError(503, 'Wallet repayments are not configured.');
    const signature = buildSignature({
      accountNo: config.accountNo,
      amount: input.amount,
      callBackURL: config.callbackUrl,
      companyName: config.companyName,
      key: config.key,
      token: input.superAppToken,
      transactionId: input.transactionId,
      transactionTime: input.transactionTime,
    });

    let body: Record<string, unknown> | null;
    try {
      const response = await this.client.request<Record<string, unknown> | null>({
        method: 'POST',
        path: '',
        headers: { authorization: `Bearer ${input.superAppToken}` },
        body: {
          accountNo: config.accountNo,
          amount: input.amount,
          callBackURL: config.callbackUrl,
          companyName: config.companyName,
          token: input.superAppToken,
          transactionId: input.transactionId,
          transactionTime: input.transactionTime,
          signature,
        },
      });
      body = response.data && typeof response.data === 'object' ? response.data : null;
    } catch (error) {
      const failure = describeExternalFailure(error);
      if (failure.status === null) {
        this.logger.error({ code: failure.code }, 'Payment gateway unreachable');
        throw new ApiError(502, 'Could not reach the payment service. Please try again.');
      }
      this.logger.error({ status: failure.status }, 'Payment gateway refused initiation');
      const answer = failure.body as { message?: unknown } | null;
      const message =
        typeof answer?.message === 'string' && failure.status < 500 ? answer.message : null;
      throw new ApiError(
        failure.status >= 500 ? 502 : 400,
        message || 'The payment could not be started.',
      );
    }

    const data = body?.data as Record<string, unknown> | undefined;
    const paymentToken = body?.token ?? body?.paymentToken ?? data?.token;
    if (typeof paymentToken !== 'string' || !paymentToken) {
      throw new ApiError(502, 'The payment service did not return a payment token.');
    }
    return { paymentToken };
  }

  /**
   * The callback does not echo back exactly what we signed: `transactionId`
   * may be the bank's reference while ours arrives as `txnRef` (or snake_case,
   * as gebeya-new reads it), the time may be cut to a date, the token may be
   * JSON-wrapped, the amount written "1000" or "1000.00". Every arrangement
   * tried is keyed on the merchant key, so this widens the search, not the trust.
   */
  verifyCallback(
    body: Record<string, unknown>,
    config: GatewayConfig,
    context: { transactionId?: string | null; transactionTime?: string | null } = {},
  ): CallbackSignatureResult {
    const received = body.Signature ?? body.signature ?? null;
    if (!received) return { valid: false, matched: null };

    const rawToken = text(body.token);
    const bareToken = unwrapSuperAppToken(rawToken) ?? rawToken;
    const claims = readTokenClaims(rawToken);

    const pick = (...values: unknown[]) => {
      const out: string[] = [];
      for (const value of values) {
        const candidate = text(value);
        if (candidate && !out.includes(candidate)) out.push(candidate);
      }
      return out.length ? out : [''];
    };

    const receivedText = text(received).toLowerCase();
    for (const transactionId of pick(
      context.transactionId,
      claims?.transactionId,
      body.transactionId,
      body.txnRef,
      body.transaction_id,
      body.txn_ref,
    )) {
      for (const transactionTime of pick(
        context.transactionTime,
        claims?.transactionTime,
        body.transactionTime,
      )) {
        for (const token of pick(bareToken, rawToken)) {
          // The amount never comes from the token claims: the signature attests the sum that moved.
          for (const amount of pick(
            ...amountForms(body.paidAmount),
            ...amountForms(body.paid_amount),
            ...amountForms(body.amount),
          )) {
            const digest = buildSignature({
              accountNo: text(body.accountNo) || config.accountNo,
              amount,
              callBackURL: config.callbackUrl,
              companyName: config.companyName,
              key: config.key,
              token,
              transactionId,
              transactionTime,
            });
            if (secretsMatch(digest.toLowerCase(), receivedText)) {
              return {
                valid: true,
                matched: `transactionId=${transactionId === text(body.transactionId) ? 'body' : 'ours'} amount=${amount}`,
              };
            }
          }
        }
      }
    }
    return { valid: false, matched: null };
  }
}
