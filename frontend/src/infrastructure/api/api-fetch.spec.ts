// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, CSRF_HEADER } from './api-fetch';
import { CSRF_TOKEN_PATH, forgetCsrfToken } from './csrf-token';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refused = () =>
  json(
    {
      success: false,
      error: { code: 'CSRF_FAILED', message: 'Not verified' },
      correlationId: 'c-1',
      timestamp: '2026-01-01T00:00:00Z',
    },
    403,
  );
const done = () => json({ success: true, data: { ok: true }, message: null });

describe('apiFetch and the CSRF token', () => {
  const calls: Array<{ url: string; csrf: string | null }> = [];
  let replies: Response[];
  let tokens: string[];
  let tokenRequests: number;

  beforeEach(() => {
    calls.length = 0;
    replies = [];
    tokens = ['first.sig', 'second.sig', 'third.sig'];
    tokenRequests = 0;
    forgetCsrfToken();
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
        if (String(input) === CSRF_TOKEN_PATH) {
          tokenRequests += 1;
          return Promise.resolve(json({ success: true, data: { token: tokens.shift() } }));
        }
        calls.push({ url: String(input), csrf: new Headers(init.headers).get(CSRF_HEADER) });
        return Promise.resolve(replies.shift() ?? done());
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads without a token', async () => {
    await apiFetch('/api/lending/loans');
    expect(tokenRequests).toBe(0);
    expect(calls[0]!.csrf).toBeNull();
  });

  it('asks for the token once and sends it with every change', async () => {
    await Promise.all([
      apiFetch('/api/a', { method: 'POST', body: {} }),
      apiFetch('/api/b', { method: 'DELETE' }),
    ]);
    await apiFetch('/api/c', { method: 'PUT', body: {} });
    expect(tokenRequests).toBe(1);
    expect(calls.map((c) => c.csrf)).toEqual(['first.sig', 'first.sig', 'first.sig']);
  });

  it('sends a refused change once more with a fresh token', async () => {
    replies = [refused()];
    const { data } = await apiFetch('/api/a', { method: 'POST', body: {} });
    expect(data).toEqual({ ok: true });
    expect(calls.map((c) => c.csrf)).toEqual(['first.sig', 'second.sig']);
  });

  it('gives up after one retry', async () => {
    replies = [refused(), refused()];
    await expect(apiFetch('/api/a', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'CSRF_FAILED',
      status: 403,
    });
    expect(calls).toHaveLength(2);
  });

  it('never repeats a change refused for another reason', async () => {
    replies = [
      json(
        {
          success: false,
          error: { code: 'FORBIDDEN', message: 'No' },
          correlationId: 'c-1',
          timestamp: '2026-01-01T00:00:00Z',
        },
        403,
      ),
    ];
    await expect(apiFetch('/api/a', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(calls).toHaveLength(1);
  });
});
