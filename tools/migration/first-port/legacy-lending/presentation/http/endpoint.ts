/**
 * The request and response an endpoint works with.
 *
 * The lending endpoints (`presentation/endpoints/**`) were written against the
 * Web `Request`/`Response` shapes of the Next.js route handlers they came from:
 * `req.headers.get(...)`, `await req.formData()`, `EndpointResponse.json(...)`.
 * These two classes are that shape over an Express request, so each endpoint
 * moved to the backend with its body unchanged. The lending controllers build
 * the request, run the endpoint and turn the response into AppCore's envelope.
 */

export interface EndpointInit {
  status?: number;
  headers?: Record<string, string>;
}

export class EndpointResponse {
  readonly status: number;
  readonly headers: Headers;
  /** `json`: `body` is the value to serialise. `binary`: `body` is the file content. */
  readonly kind: 'json' | 'binary';
  readonly body: unknown;

  constructor(body?: Uint8Array | string | null, init: EndpointInit = {}, kind?: 'json') {
    this.status = init.status ?? 200;
    this.headers = new Headers(init.headers);
    this.kind = kind ?? 'binary';
    this.body = body ?? null;
  }

  static json(data: unknown, init: EndpointInit = {}): EndpointResponse {
    const response = new EndpointResponse(null, init, 'json');
    (response as { body: unknown }).body = data;
    return response;
  }
}

/** A multipart upload as the BFF forwards it: fields and base64 file parts in JSON. */
export interface ForwardedForm {
  fields?: Record<string, string>;
  files?: Record<string, { name: string; type?: string; content: string }>;
}

export interface EndpointRequestInit {
  method: string;
  /** Absolute URL, so `new URL(req.url)` works. */
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

const FORM_KEY = '__form';

function isForwardedForm(body: unknown): body is { [FORM_KEY]: ForwardedForm } {
  return (
    typeof body === 'object' &&
    body !== null &&
    FORM_KEY in body &&
    typeof (body as Record<string, unknown>)[FORM_KEY] === 'object'
  );
}

export class EndpointRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  private readonly rawBody: unknown;

  constructor(init: EndpointRequestInit) {
    this.method = init.method.toUpperCase();
    this.url = init.url;
    this.rawBody = init.body;
    const headers = new Headers();
    for (const [name, value] of Object.entries(init.headers)) {
      if (value === undefined) continue;
      headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    if (isForwardedForm(init.body)) {
      const form = init.body[FORM_KEY];
      const bytes = Object.values(form.files ?? {}).reduce(
        (total, file) => total + Math.floor((file.content.length * 3) / 4),
        0,
      );
      headers.set('content-type', 'multipart/form-data');
      headers.set('content-length', String(bytes));
    }
    this.headers = headers;
  }

  /** The JSON body as text (empty when there is none), as a route handler would read it. */
  text(): Promise<string> {
    const body = this.rawBody;
    if (body === undefined || body === null) return Promise.resolve('');
    if (typeof body === 'string') return Promise.resolve(body);
    if (typeof body === 'object' && Object.keys(body).length === 0) return Promise.resolve('');
    return Promise.resolve(JSON.stringify(body));
  }

  async json(): Promise<unknown> {
    const text = await this.text();
    return text ? (JSON.parse(text) as unknown) : {};
  }

  /** The upload the BFF forwarded, as real `FormData` with `File` parts. */
  formData(): Promise<FormData> {
    if (!isForwardedForm(this.rawBody)) {
      return Promise.reject(new TypeError('The request does not carry form data.'));
    }
    const forwarded = this.rawBody[FORM_KEY];
    const form = new FormData();
    for (const [name, value] of Object.entries(forwarded.fields ?? {})) {
      form.set(name, String(value));
    }
    for (const [name, file] of Object.entries(forwarded.files ?? {})) {
      const bytes = Buffer.from(String(file.content ?? ''), 'base64');
      form.set(
        name,
        new File([new Uint8Array(bytes)], String(file.name ?? 'upload'), {
          type: file.type ? String(file.type) : 'application/octet-stream',
        }),
      );
    }
    return Promise.resolve(form);
  }
}

export interface EndpointContext {
  params: Promise<Record<string, string>>;
}

export type EndpointHandler = (req: EndpointRequest, context: EndpointContext) => unknown;

export type EndpointModule = Partial<
  Record<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', EndpointHandler>
>;
