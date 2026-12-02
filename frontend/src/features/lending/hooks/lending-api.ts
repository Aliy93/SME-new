'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { apiFetch, type ApiRequestInit } from '@/infrastructure/api/api-fetch';
import type { ApiData, ApiOperation } from '@/shared/api';
import { changeReasonHeaders, type ApprovalTicket } from '@/shared/data/approval';
import { toPaginated } from '@/shared/data/resource';

/**
 * The data layer of the lending screens (TanStack Query): component → hook →
 * /api/lending/… (Next.js) → NestJS. Each resource's hook file is a few lines
 * built on these, typed by the backend operation it reaches:
 *
 *   export const useLoans = (params: LoanListParams) =>
 *     useLendingPage<'GET /lending/loans'>('/loans', params);
 *   export const useWriteOff = () =>
 *     useLendingAction<'POST /lending/loans/{id}/write-off', { id: string; reason: string }>(
 *       ({ id, reason }) => ({ path: `/loans/${id}/write-off`, body: { reason } }));
 *
 * Changes to money and pricing resolve to an ApprovalTicket (HTTP 202): the
 * screens pass the result to useSaveFeedback(), which tells the maker it is
 * waiting for a checker. A successful action refreshes every lending query —
 * one loan's repayment moves balances, the ledger, the dashboard and reports.
 */

type Operation = Extract<ApiOperation, `${string} /lending/${string}`>;
export type QueryValue = string | number | boolean | null | undefined;
export type LendingQuery = Record<string, QueryValue>;

const STAFF_BASE = '/api/lending';
const BORROWER_BASE = '/api/app';

export const lendingKeys = {
  all: ['lending'] as const,
  borrowerApp: ['lending-app'] as const,
  of: (path: string, query?: LendingQuery) => ['lending', path, cleanQuery(query)] as const,
};

/** Drops empty values, so "no filter" and "filter cleared" share one cache entry. */
export function cleanQuery(query: LendingQuery = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    out[key] = String(value);
  }
  return out;
}

export interface LendingQueryOptions {
  enabled?: boolean;
  staleTime?: number;
  /** A number, or a function of the current data (return false to stop polling). */
  refetchInterval?: number | false | ((data: unknown) => number | false);
  /** Polling that should not keep an idle session alive or toast on failure. */
  background?: boolean;
  /** Borrower-app call (/api/app, borrower cookie) instead of the staff console. */
  borrower?: boolean;
}

const base = (options?: { borrower?: boolean }) => (options?.borrower ? BORROWER_BASE : STAFF_BASE);
/**
 * The borrower app's screens show what the server has now, as gebeya-new's
 * server-rendered pages do: read again on each visit and whenever the app comes
 * back to the front (from the super app's PIN prompt, say). A query may ask for longer.
 */
const staleTimeOf = (options: LendingQueryOptions) =>
  options.staleTime ?? (options.borrower ? 0 : undefined);
const keyOf = (path: string, query: LendingQuery | undefined, options?: { borrower?: boolean }) =>
  options?.borrower
    ? ([...lendingKeys.borrowerApp, path, cleanQuery(query)] as const)
    : lendingKeys.of(path, query);

/** One record or report. */
export function useLendingData<K extends Operation>(
  path: string,
  query?: LendingQuery,
  options: LendingQueryOptions = {},
) {
  return useQuery({
    queryKey: keyOf(path, query, options),
    queryFn: async ({ signal }) =>
      (
        await apiFetch<ApiData<K>>(`${base(options)}${path}`, {
          query: cleanQuery(query),
          signal,
          background: options.background,
        })
      ).data,
    enabled: options.enabled,
    staleTime: staleTimeOf(options),
    refetchInterval: intervalOf(options.refetchInterval),
    meta: options.background ? { backgroundErrorToast: false } : undefined,
  });
}

function intervalOf(interval: LendingQueryOptions['refetchInterval']) {
  if (typeof interval !== 'function') return interval;
  return (query: { state: { data: unknown } }) => interval(query.state.data);
}

type ItemOf<K extends Operation> = ApiData<K> extends Array<infer T> ? T : never;

/** A page of a server-paged list (keeps the previous page while the next loads). */
export function useLendingPage<K extends Operation>(
  path: string,
  query?: LendingQuery,
  options: LendingQueryOptions = {},
) {
  return useQuery({
    queryKey: keyOf(path, query, options),
    queryFn: async ({ signal }) =>
      toPaginated(
        await apiFetch<Array<ItemOf<K>>>(`${base(options)}${path}`, {
          query: cleanQuery(query),
          signal,
          background: options.background,
        }),
      ),
    placeholderData: keepPreviousData,
    enabled: options.enabled,
    staleTime: staleTimeOf(options),
    refetchInterval: options.refetchInterval,
  });
}

export interface LendingActionRequest {
  path: string;
  method?: NonNullable<ApiRequestInit['method']>;
  body?: unknown;
  /** The maker's justification, shown to the checker (maker–checker changes). */
  reason?: string | null;
}

export interface LendingActionResult<T> {
  data: T;
  message: string | null;
  /** 202: the change is waiting for a checker and `data` is the approval ticket. */
  status: number;
}

/**
 * A change. Resolves to the endpoint's data — or the approval ticket when the
 * backend queued it — with the backend's message for the toast.
 */
export function useLendingAction<K extends Operation, TVars = void>(
  build: (vars: TVars) => LendingActionRequest,
  options: { invalidates?: QueryKey[] | false; borrower?: boolean } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: TVars): Promise<LendingActionResult<ApiData<K> | ApprovalTicket>> => {
      const req = build(vars);
      const res = await apiFetch<ApiData<K> | ApprovalTicket>(`${base(options)}${req.path}`, {
        method: req.method ?? 'POST',
        body: req.body,
        headers: changeReasonHeaders(req.reason),
        timeoutMs: 120_000,
      });
      return { data: res.data, message: res.message, status: res.status };
    },
    onSuccess: () => {
      if (options.invalidates === false) return undefined;
      const keys = options.invalidates ?? [
        options.borrower ? lendingKeys.borrowerApp : lendingKeys.all,
      ];
      // Approvals too: a queued change shows up in the maker's "my requests".
      return Promise.all(
        [...keys, ['approvals']].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
  });
}

/** The BFF URL of a lending download (CSV export, document). */
export const lendingDownloadPath = (path: string) => `${STAFF_BASE}${path}`;

/** Reads a chosen file as the `{ name, content }` (base64) the upload endpoints take. */
export async function fileToUpload(file: File): Promise<{ name: string; content: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return { name: file.name, content: btoa(binary) };
}
