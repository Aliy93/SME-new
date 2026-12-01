import { Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { ExternalApiClientFactory } from '#core/infrastructure/external-api/external-api.factory.js';
import { HttpLendingCoreBankingAdapter } from './http-lending-core-banking.adapter.js';

const PAYOUT = {
  requestId: 'req-1',
  creditAccount: '1000123456789',
  amount: '1000.00',
  providerCode: 'NIB',
  loanNumber: 'LN-1',
};

function adapter(factory = new ExternalApiClientFactory()) {
  return new HttpLendingCoreBankingAdapter(
    {
      lending: {
        coreBanking: {
          accountsUrl: 'https://bank.test/accounts',
          disbursementUrl: 'https://bank.test/disburse',
          customerInfoUrl: null,
          statementUrl: null,
          username: null,
          password: null,
          phoneFormat: 'local',
          timeoutMs: 1000,
          disbursementTimeoutMs: 4500,
          statementTimeoutMs: 1000,
          statementWorkers: 3,
        },
      },
    } as unknown as AppConfig,
    factory,
  );
}

describe('how long core banking may take', () => {
  it('gives a payout its own, longer wait than a lookup: unanswered, it is booked "not confirmed"', () => {
    const factory = new ExternalApiClientFactory();
    const create = vi.spyOn(factory, 'create');
    adapter(factory);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'cbs-disbursement', timeoutMs: 4500 }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'cbs-accounts', timeoutMs: 1000 }));
  });
});

/** Answers every call with one response, through the real HTTP client. */
function bankAnswers(status: number, body: string, contentType = 'application/json') {
  const fetchMock = vi.fn(() =>
    Promise.resolve(new Response(body, { status, headers: { 'content-type': contentType } })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function callFails(code: string) {
  const error = Object.assign(new TypeError('fetch failed'), { cause: { code } });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(error)),
  );
}

describe('a payout sent to core banking', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is paid when the bank says so and gives its reference', async () => {
    const body = JSON.stringify({ status: 'Success', status_code: 200, transactionId: 'FT26330ABCDE' });
    const fetchMock = bankAnswers(200, body);
    await expect(adapter().disburse(PAYOUT)).resolves.toEqual({
      outcome: 'SUCCEEDED',
      reference: 'FT26330ABCDE',
      httpStatus: 200,
      responseBody: body,
      errorMessage: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['status Failed', '{"status":"Failed","message":"Account closed"}', 'FAILED'],
    ['a 401 in the body', '{"statusCode":401,"message":"Unauthorized"}', 'FAILED'],
    ['status Error with a 500', '{"status":"Error","status_code":500,"message":"External API Call Failed"}', 'UNKNOWN'],
    ['success without a reference', '{"status":"Success","transactionId":null}', 'UNKNOWN'],
    ['an empty body', '', 'UNKNOWN'],
    ['an HTML page', '<html>maintenance</html>', 'UNKNOWN'],
  ] as const)('HTTP 200 with %s is never paid', async (_label, body, outcome) => {
    bankAnswers(200, body, body.startsWith('<') ? 'text/html' : 'application/json');
    const result = await adapter().disburse(PAYOUT);
    expect(result.outcome).toBe(outcome);
    expect(result.reference).toBeNull();
    expect(result.httpStatus).toBe(200);
    expect(result.errorMessage).toBeTruthy();
    // What the bank answered is kept for whoever resolves it.
    expect(result.responseBody).toBe(body || null);
  });

  it.each([
    [400, 'FAILED'],
    [503, 'UNKNOWN'],
  ] as const)('HTTP %i is %s', async (status, outcome) => {
    bankAnswers(status, '{"message":"no"}');
    await expect(adapter().disburse(PAYOUT)).resolves.toMatchObject({
      outcome,
      httpStatus: status,
      errorMessage: `Core banking responded ${status} (no).`,
    });
  });

  it('is unknown when no answer came back', async () => {
    callFails('ECONNRESET');
    await expect(adapter().disburse(PAYOUT)).resolves.toMatchObject({ outcome: 'UNKNOWN', httpStatus: null });
  });

  it('is failed when it was provably never sent', async () => {
    callFails('ECONNREFUSED');
    await expect(adapter().disburse(PAYOUT)).resolves.toMatchObject({ outcome: 'FAILED', httpStatus: null });
  });
});
