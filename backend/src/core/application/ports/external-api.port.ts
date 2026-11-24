/**
 * Contract of the centralized external API client (principle 4). Adapters in
 * the infrastructure layer depend on this; business code depends on feature
 * ports (e.g. CoreBankingPort), never on HTTP.
 */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ExternalRequest {
  method: HttpMethod;
  /** Relative to the client base URL. Empty: the base URL exactly as configured. */
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  body?: unknown;
  /** Sent as application/x-www-form-urlencoded instead of a JSON body. */
  form?: Record<string, string>;
  /** Overrides the client default timeout. */
  timeoutMs?: number;
  /** Explicitly allow retrying a non-idempotent method (only when the remote API is idempotent). */
  retryable?: boolean;
  signal?: AbortSignal;
}

export interface ExternalResponse<T> {
  status: number;
  headers: Record<string, string>;
  data: T;
  durationMs: number;
}

/**
 * What is known about a failed external call, for callers whose next step
 * depends on it (a payment instruction must not be treated as "not sent" when
 * it may have arrived).
 */
export interface ExternalFailure {
  /** HTTP status of the answer, when there was one. */
  status: number | null;
  /** Parsed body of the answer (JSON or text), when there was one. */
  body: unknown;
  /**
   * false: provably never reached the remote system (circuit open, connection
   * refused, unknown host, invalid URL). true: an answer came back.
   * null: unknown — it may have arrived (timeout, connection reset).
   */
  reached: boolean | null;
  /** Network error code (ECONNREFUSED, ETIMEDOUT, …) or TIMEOUT / CIRCUIT_OPEN. */
  code: string | null;
  message: string;
}

export interface ExternalApiClient {
  readonly name: string;
  request<T>(req: ExternalRequest): Promise<ExternalResponse<T>>;
  /** Runs `primary`, falling back to `fallback` when the call fails or the circuit is open. */
  withFallback<T>(
    primary: () => Promise<T>,
    fallback: (error: unknown) => T | Promise<T>,
  ): Promise<T>;
}
