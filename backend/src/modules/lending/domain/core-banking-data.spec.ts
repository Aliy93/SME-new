import { disbursementReference, readDisbursementAnswer } from './core-banking-data.js';

/** The bank middleware's answers, as recorded in the pilot. */
const PAID = {
  creditAccount: '1000123456789',
  debitAccount: 'ETB1278000010001',
  debitAmount: '1000',
  message: 'Disbursement Completed Success',
  providerId: 'NIB',
  status: 'Success',
  status_code: 200,
  transactionId: 'FT26E2E00001',
};
const ERROR_IN_A_200 = {
  creditAccount: null,
  debitAccount: null,
  debitAmount: null,
  message: 'External API Call Failed',
  providerId: null,
  status: 'Error',
  status_code: 500,
  transactionId: null,
};

describe('the bank’s answer to a payout', () => {
  it('is paid only with a success status and a transaction reference', () => {
    expect(readDisbursementAnswer(200, PAID)).toEqual({
      outcome: 'SUCCEEDED',
      reference: 'FT26E2E00001',
      message: null,
    });
    expect(readDisbursementAnswer(201, { Status: 'SUCCESS', transaction_id: 26001 })).toMatchObject({
      outcome: 'SUCCEEDED',
      reference: '26001',
    });
  });

  it.each([
    ['no reference', { ...PAID, transactionId: null }],
    ['an empty reference', { ...PAID, transactionId: '  ' }],
    ['a reference spelled null', { ...PAID, transactionId: 'null' }],
    ['a reference and no status', { transactionId: 'FT26E2E00001' }],
    ['a success status beside an error code', { ...PAID, status_code: 500 }],
    ['a success status beside a refusal code', { ...PAID, status_code: 400 }],
    ['an error status beside a reference', { ...PAID, status: 'Error' }],
    ['a refusal beside a reference', { ...PAID, status: 'Failed' }],
    ['an unfamiliar status', { status: 'Queued', transactionId: 'FT26E2E00001' }],
  ])('is unknown with %s', (_label, body) => {
    expect(readDisbursementAnswer(200, body)).toMatchObject({ outcome: 'UNKNOWN' });
  });

  it('is unknown when the middleware lost track of the transfer', () => {
    // Not a refusal: a call that failed on the way may still have been carried out.
    expect(readDisbursementAnswer(200, ERROR_IN_A_200)).toEqual({
      outcome: 'UNKNOWN',
      reference: null,
      message:
        'Core banking’s answer does not say that the payout was made (status "Error", code 500, External API Call Failed).',
    });
  });

  it.each([
    ['an empty body', undefined],
    ['null', null],
    ['an empty object', {}],
    ['a list', [PAID]],
    ['an HTML page', '<html><body>Service temporarily unavailable</body></html>'],
    ['plain text', 'OK'],
  ])('is unknown for %s', (_label, body) => {
    expect(readDisbursementAnswer(200, body)).toEqual({
      outcome: 'UNKNOWN',
      reference: null,
      message: 'Core banking’s answer could not be read.',
    });
  });

  it.each([
    ['status Failed', { status: 'Failed', message: 'Insufficient funds' }],
    ['status Rejected', { status: 'REJECTED' }],
    ['a 401 in the body', { statusCode: 401, message: 'Unauthorized' }],
    ['a 400 in the body', { status: 'Error', status_code: '400', message: 'Account is closed' }],
  ])('is failed for a clear refusal: %s', (_label, body) => {
    expect(readDisbursementAnswer(200, body)).toMatchObject({ outcome: 'FAILED', reference: null });
  });

  it('says why a payout was refused', () => {
    expect(readDisbursementAnswer(200, { status: 'Failed', message: 'Account is closed' }).message).toBe(
      'Core banking refused the payout (status "Failed", Account is closed).',
    );
  });

  it.each([
    [400, 'FAILED'],
    [401, 'FAILED'],
    [404, 'FAILED'],
    [422, 'FAILED'],
    // Timed out, or a duplicate of an instruction already sent.
    [408, 'UNKNOWN'],
    [409, 'UNKNOWN'],
    [500, 'UNKNOWN'],
    [502, 'UNKNOWN'],
    [503, 'UNKNOWN'],
    [504, 'UNKNOWN'],
    [302, 'UNKNOWN'],
  ] as const)('HTTP %i is %s', (status, outcome) => {
    expect(readDisbursementAnswer(status, { message: 'x' })).toMatchObject({ outcome });
  });

  it('is unknown when a refused call carries a reference', () => {
    expect(readDisbursementAnswer(400, { transactionId: 'FT26E2E00002' })).toMatchObject({
      outcome: 'UNKNOWN',
      reference: 'FT26E2E00002',
    });
  });
});

describe('the transaction reference', () => {
  it('is read under each of its names', () => {
    expect(disbursementReference({ transactionId: ' FT1 ' })).toBe('FT1');
    expect(disbursementReference({ transactionid: 'FT2' })).toBe('FT2');
    expect(disbursementReference({ transaction_id: 3 })).toBe('3');
  });

  it('is absent rather than a placeholder', () => {
    for (const value of [null, undefined, '', ' ', 'null', 'undefined', 0, {}, []]) {
      expect(disbursementReference({ transactionId: value })).toBeNull();
    }
    expect(disbursementReference('FT1')).toBeNull();
    expect(disbursementReference(null)).toBeNull();
  });
});
