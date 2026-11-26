/**
 * Calls the backend the way the BFF does: every request signed with the BFF's
 * service identity (protocol v1, see src/core/infrastructure/crypto/
 * request-signature.ts) and carrying the end user's address, so per-address
 * limits apply per simulated person, as they do in production.
 */
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { Refusal } from './harness.mjs';

const SCHEME = 'APPCORE-HMAC-SHA256';
export const BORROWER_SESSION = 'x-lending-borrower-session';

/** The first SERVICE_CLIENTS entry: the BFF's id and shared secret. */
export function serviceIdentity(dotenv) {
  const raw = process.env.SERVICE_CLIENTS ?? dotenv.SERVICE_CLIENTS ?? '';
  const first = raw
    .split(',')
    .map((p) => p.trim())
    .find(Boolean);
  const at = first?.indexOf(':') ?? -1;
  if (!first || at <= 0) throw new Refusal('SERVICE_CLIENTS is not set in backend/.env.');
  return { clientId: first.slice(0, at).trim(), secret: first.slice(at + 1).trim() };
}

function signature(input, secret) {
  const canonical = [
    SCHEME,
    input.method.toUpperCase(),
    input.pathWithQuery,
    input.timestamp,
    input.nonce,
    input.correlationId,
    input.clientIp,
    createHash('sha256')
      .update(input.body ?? '')
      .digest('hex'),
  ].join('\n');
  return `v1=${createHmac('sha256', secret).update(canonical).digest('base64url')}`;
}

/** What a refusal said, for the report: the error code and message. */
function describe(body, failure) {
  if (failure) return failure;
  const error = body?.error;
  if (error) return `${error.code ?? ''} ${String(error.message ?? '').slice(0, 120)}`.trim();
  if (typeof body?.message === 'string') return body.message.slice(0, 120);
  return '';
}

export class Api {
  constructor({ baseUrl, identity, metrics, timeoutMs = 30_000 }) {
    this.baseUrl = baseUrl;
    this.identity = identity;
    this.metrics = metrics;
    this.timeoutMs = timeoutMs;
  }

  /**
   * `statusOf` turns the HTTP status into the one to record, for an answer
   * that carries its real status inside the envelope (the gateway callback).
   */
  async call(label, method, path, { body, ip = '127.0.0.1', token, headers = {}, statusOf } = {}) {
    const raw = body === undefined ? undefined : JSON.stringify(body);
    const signed = {
      method,
      pathWithQuery: path,
      timestamp: String(Date.now()),
      nonce: randomUUID(),
      correlationId: randomUUID(),
      clientIp: ip,
      body: raw,
    };
    const h = {
      'x-appcore-client-id': this.identity.clientId,
      'x-appcore-timestamp': signed.timestamp,
      'x-appcore-nonce': signed.nonce,
      'x-correlation-id': signed.correlationId,
      'x-appcore-client-ip': ip,
      'x-appcore-signature': signature(signed, this.identity.secret),
      ...(raw === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    };
    const started = performance.now();
    let status = 0;
    let envelope = null;
    let failure = null;
    try {
      const response = await fetch(this.baseUrl + path, {
        method,
        headers: h,
        body: raw,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      status = response.status;
      const text = await response.text();
      try {
        envelope = text ? JSON.parse(text) : null;
      } catch {
        envelope = { message: text.slice(0, 120) };
      }
    } catch (error) {
      failure =
        error?.name === 'TimeoutError'
          ? 'timed out'
          : (error?.cause?.code ?? error?.message ?? 'failed');
    }
    const elapsed = performance.now() - started;
    const effective = statusOf ? statusOf(status, envelope) : status;
    if (label) {
      this.metrics.record(
        label,
        effective,
        elapsed,
        effective >= 400 || effective === 0 ? describe(envelope, failure) : null,
      );
    }
    return {
      status,
      effective,
      ms: elapsed,
      body: envelope,
      data: envelope?.data,
      error: envelope?.error,
      meta: envelope?.meta,
      failure,
    };
  }
}

/**
 * A staff account signed in once; requests may come from any address (a
 * session is not tied to one). Signs in again, once for everybody, if the
 * access token expired.
 */
export class Staff {
  constructor(api, username, password, ip) {
    this.api = api;
    this.username = username;
    this.password = password;
    this.ip = ip;
    this.token = null;
    this.renewal = null;
  }

  async signIn() {
    const reply = await this.api.call('staff.sign-in', 'POST', '/api/v1/auth/login', {
      body: { username: this.username, password: this.password },
      ip: this.ip,
    });
    if (reply.data?.status !== 'AUTHENTICATED') {
      throw new Error(
        `Sign-in of ${this.username} failed: ${reply.status} ${JSON.stringify(reply.error ?? reply.data ?? reply.failure)}`,
      );
    }
    this.token = reply.data.tokens.accessToken;
    return this;
  }

  async request(label, method, path, body, { ip = this.ip, headers } = {}) {
    const used = this.token;
    let reply = await this.api.call(label, method, path, { body, ip, token: used, headers });
    if (reply.status === 401) {
      if (this.token === used) this.renewal ??= this.signIn().finally(() => (this.renewal = null));
      await this.renewal;
      reply = await this.api.call(label, method, path, { body, ip, token: this.token, headers });
    }
    return reply;
  }

  get(label, path, options) {
    return this.request(label, 'GET', path, undefined, options);
  }

  post(label, path, body, options) {
    return this.request(label, 'POST', path, body, options);
  }
}

/** A borrower in the super app: their own phone, address and super-app token. */
export class Borrower {
  constructor(api, { index, phone, token, ip }) {
    this.api = api;
    this.index = index;
    this.phone = phone;
    this.token = token;
    this.ip = ip;
    this.session = null;
    this.accountNumber = null;
    this.loans = [];
    /** No new wallet payment until then: one of theirs was left open on purpose. */
    this.blockedUntil = 0;
    this.busy = false;
  }

  async call(label, method, path, body) {
    const reply = await this.api.call(label, method, `/api/v1/lending/app${path}`, {
      body,
      ip: this.ip,
      headers: this.session ? { [BORROWER_SESSION]: this.session } : {},
    });
    const issued = reply.meta?.borrowerSession;
    if (issued) this.session = issued.token;
    else if (issued === null) this.session = null;
    return reply;
  }

  /** Signs in with the super-app token (the real path, not the test sign-in). */
  async connect() {
    this.session = null;
    const reply = await this.call('borrower.connect', 'POST', '/auth/connect', {
      superAppToken: this.token,
    });
    if (reply.status !== 200 || !this.session) {
      throw new Error(
        `Borrower ${this.phone} could not sign in: ${reply.status} ${JSON.stringify(reply.error ?? reply.failure)}`,
      );
    }
    return reply;
  }

  get activeLoan() {
    return this.loans.find((l) => l.status === 'ACTIVE') ?? null;
  }
}
