import { AppError } from '#core/domain/errors/app-error.js';
import { ErrorCode } from '#core/domain/errors/error-codes.js';

const STATUS_CODES: Record<number, ErrorCode> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  413: ErrorCode.PAYLOAD_TOO_LARGE,
  415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  422: ErrorCode.BUSINESS_RULE_VIOLATION,
  429: ErrorCode.RATE_LIMITED,
  502: ErrorCode.EXTERNAL_SERVICE_ERROR,
  503: ErrorCode.SERVICE_UNAVAILABLE,
  504: ErrorCode.EXTERNAL_SERVICE_TIMEOUT,
};

/** The AppCore error code a lending HTTP status maps to. */
export function codeFor(status: number): ErrorCode {
  return STATUS_CODES[status] ?? (status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST);
}

/**
 * An error whose message is written for the caller and is safe to return.
 *
 * The lending services say what went wrong with an HTTP status, as they always
 * did (`new ApiError(409, 'This loan is already closed.')`). It is an AppCore
 * `AppError`, so the global exception filter turns it into the standard error
 * envelope with the matching error code; `field` travels in `details`.
 */
export class ApiError extends AppError {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(codeFor(status), {
      message,
      details: field ? { field } : undefined,
      exposeMessage: true,
    });
    this.name = 'ApiError';
    this.status = status;
    this.field = field;
  }
}

/** The bank or teller reference is already on another receipt: the same money, recorded before. */
export class ReferenceTakenError extends ApiError {
  constructor(
    readonly reference: string,
    readonly receipt: string,
  ) {
    super(409, `Reference ${reference} was already posted as ${receipt}.`, 'reference');
    this.name = 'ReferenceTakenError';
  }
}

/** Core banking could not answer (not configured, unreachable, or refused). */
export class CoreBankingError extends ApiError {
  constructor(message: string) {
    super(502, message);
    this.name = 'CoreBankingError';
  }
}

/** An uploaded workbook could not be read; the message says why and is safe to show. */
export class SpreadsheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpreadsheetError';
  }
}

/** Reads the first sheet of a workbook (see the SpreadsheetReader port). */
export type ReadWorkbook = (bytes: Uint8Array) => string[][];
