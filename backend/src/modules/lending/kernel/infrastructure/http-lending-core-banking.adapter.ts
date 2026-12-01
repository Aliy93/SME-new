import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { ExternalApiClient } from '#core/application/ports/external-api.port.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { describeExternalFailure } from '#core/infrastructure/external-api/http-external-api.client.js';
import {
  parseAccounts,
  parseCustomerInfo,
  parseStatement,
  readDisbursementAnswer,
  type CbsAccount,
  type CbsCustomerInfo,
  type CbsStatementLine,
  type DisbursementCallResult,
} from '#modules/lending/domain/core-banking-data.js';
import { CoreBankingError } from '#modules/lending/domain/errors.js';
import { toLocalPhone } from '#modules/lending/domain/format.js';
import type { LendingCoreBanking } from '../application/ports/lending-core-banking.port.js';

type Operation = 'accounts' | 'disbursement' | 'customerInfo' | 'statement';

const yyyymmdd = (date: Date) => date.toISOString().slice(0, 10).replace(/-/g, '');

function bodyText(body: unknown): string | null {
  if (body === undefined || body === null || body === '') return null;
  return (typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 4000);
}

/** An answer that came back, read by its body: an HTTP 200 alone does not mean the money moved. */
function disbursementResult(httpStatus: number, body: unknown): DisbursementCallResult {
  const { outcome, reference, message } = readDisbursementAnswer(httpStatus, body);
  return { outcome, reference, httpStatus, responseBody: bodyText(body), errorMessage: message };
}

/**
 * Core banking over HTTP, through AppCore's external client (timeouts, circuit
 * breaker, correlation ids, logging without bodies). Each service is a full
 * URL in the configuration (CBS_*_URL, or the EXTERNAL_* names of the previous
 * deployment) with optional basic authentication. Nothing falls back to a
 * built-in credential.
 *
 * Calls are POSTs and are never retried: a disbursement must not be sent twice.
 */
@Injectable()
export class HttpLendingCoreBankingAdapter implements LendingCoreBanking {
  readonly simulated = false;
  private readonly clients = new Map<Operation, ExternalApiClient>();
  private readonly cbs: AppConfig['lending']['coreBanking'];

  constructor(@Inject(APP_CONFIG) config: AppConfig, factory: ExternalApiClientFactory) {
    this.cbs = config.lending.coreBanking;
    const auth =
      this.cbs.username && this.cbs.password
        ? `Basic ${Buffer.from(`${this.cbs.username}:${this.cbs.password}`).toString('base64')}`
        : null;
    const urls: Record<Operation, string | null> = {
      accounts: this.cbs.accountsUrl,
      disbursement: this.cbs.disbursementUrl,
      customerInfo: this.cbs.customerInfoUrl,
      statement: this.cbs.statementUrl,
    };
    for (const [operation, url] of Object.entries(urls) as Array<[Operation, string | null]>) {
      if (!url) continue;
      this.clients.set(
        operation,
        factory.create({
          name: `cbs-${operation}`,
          baseUrl: url,
          // A payout waits longer than a lookup: unanswered, it is booked "not confirmed".
          timeoutMs: operation === 'disbursement' ? this.cbs.disbursementTimeoutMs : this.cbs.timeoutMs,
          defaultHeaders: auth ? { authorization: auth } : undefined,
          retry: { maxAttempts: 1 },
          circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 30_000 },
        }),
      );
    }
  }

  private phone(phone: string): string {
    return this.cbs.phoneFormat === 'local' ? toLocalPhone(phone) : phone;
  }

  private async post(
    operation: Operation,
    body: unknown,
    notConfigured: string,
    failed: (status: string) => string,
    timeoutMs?: number,
  ): Promise<unknown> {
    const client = this.clients.get(operation);
    if (!client) throw new CoreBankingError(notConfigured);
    try {
      const response = await client.request<unknown>({ method: 'POST', path: '', body, timeoutMs });
      return response.data;
    } catch (error) {
      const failure = describeExternalFailure(error);
      throw new CoreBankingError(failed(failure.status ? String(failure.status) : (failure.code ?? 'NETWORK')));
    }
  }

  async customerAccounts(phone: string, options: { timeoutMs?: number } = {}): Promise<CbsAccount[]> {
    const json = await this.post(
      'accounts',
      { phoneNumber: this.phone(phone) },
      'The account lookup service is not configured.',
      (status) => `Account lookup failed with status ${status}.`,
      options.timeoutMs,
    );
    return parseAccounts(json);
  }

  async disburse(input: {
    requestId: string;
    creditAccount: string;
    amount: string;
    providerCode: string;
    loanNumber: string;
  }): Promise<DisbursementCallResult> {
    const client = this.clients.get('disbursement');
    if (!client) {
      return {
        outcome: 'FAILED',
        reference: null,
        httpStatus: null,
        responseBody: null,
        errorMessage: 'Disbursement service is not configured.',
        sent: false,
      };
    }
    try {
      const response = await client.request<unknown>({
        method: 'POST',
        path: '',
        body: {
          creditAccount: input.creditAccount,
          providerId: input.providerCode,
          amount: Number(input.amount),
          loanId: input.loanNumber,
          requestId: input.requestId,
        },
      });
      return disbursementResult(response.status, response.data);
    } catch (error) {
      const failure = describeExternalFailure(error);
      if (failure.status !== null) return disbursementResult(failure.status, failure.body);
      return {
        // Provably never sent → FAILED; anything else may have arrived → UNKNOWN.
        outcome: failure.reached === false ? 'FAILED' : 'UNKNOWN',
        reference: null,
        httpStatus: null,
        responseBody: null,
        errorMessage: `${failure.code ?? 'NETWORK'}: ${failure.message}`.slice(0, 1000),
        ...(failure.reached === false ? { sent: false } : {}),
      };
    }
  }

  async customerInfo(accountNumber: string): Promise<CbsCustomerInfo> {
    const json = await this.post(
      'customerInfo',
      { accountNumber },
      'The customer information service is not configured.',
      (status) => `Customer information lookup failed with status ${status}.`,
      this.cbs.statementTimeoutMs,
    );
    return parseCustomerInfo(json);
  }

  async statement(accountNumber: string, from: Date, to: Date): Promise<CbsStatementLine[]> {
    const json = await this.post(
      'statement',
      { accountNumber, startDate: yyyymmdd(from), endDate: yyyymmdd(to) },
      'The account statement service is not configured.',
      (status) => `Statement lookup failed with status ${status}.`,
      this.cbs.statementTimeoutMs,
    );
    return parseStatement(json);
  }
}
