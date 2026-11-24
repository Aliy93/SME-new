import 'server-only';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/features/auth/api/session';
import { backend } from '@/infrastructure/api/backend';
import { appConfig } from '@/infrastructure/config/app.config';
import { isApiClientError } from '@/shared/errors/api-client-error';
import { BORROWER_SESSION_HEADER, readBorrowerToken } from './borrower-cookie';
import type { LendingViews } from './view-data.generated';
import { decodeView } from './view-codec';

/**
 * Data for a lending page, from its backend view.
 *
 *   const { loans, total } = await loadView('admin', 'loans', props);
 *
 * The page's markup is the SME server component's, unchanged; what it read
 * from the database now comes from `GET /lending/{area}/views/{key}` (see
 * backend modules/lending/presentation/views). Staff views carry the user's
 * access token, borrower views the borrower session token. A view that says
 * "not found" or "go elsewhere" becomes the page's notFound() / redirect().
 */

export interface LendingPageProps {
  params?: Promise<Record<string, string | string[] | undefined>>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

/** Async components on a page pass their props instead. */
export interface LendingComponentInput {
  props: Record<string, unknown>;
}

type ViewInput = LendingPageProps | LendingComponentInput | Record<string, never>;

/** Untyped view data (a view missing from view-data.generated.ts). */
export type ViewData = Record<string, unknown>;

/** The data of view `key` in `area`, as generated from the backend (tools/migration/gen-view-types.mjs). */
export type ViewOf<A extends string, K extends string> = `${A}:${K}` extends keyof LendingViews
  ? LendingViews[`${A}:${K}`]
  : ViewData;

function isComponentInput(input: ViewInput): input is LendingComponentInput {
  return 'props' in input;
}

/** `loans/:id` + { id: 'x' } → `loans/x`. */
function resolveKey(key: string, params: Record<string, string | string[] | undefined>): string {
  return key
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (!segment.startsWith(':')) return segment;
      const value = params[segment.slice(1)];
      return encodeURIComponent(Array.isArray(value) ? (value[0] ?? '') : (value ?? ''));
    })
    .join('/');
}

export async function loadView<A extends 'admin' | 'app', K extends string>(
  area: A,
  key: K,
  input: ViewInput,
): Promise<ViewOf<A, K>> {
  const query = new URLSearchParams();
  let path: string;
  if (isComponentInput(input)) {
    path = key;
    query.set('__props', JSON.stringify(input.props));
  } else {
    const pageInput = input as LendingPageProps;
    const none: Record<string, string | string[] | undefined> = {};
    const [params, searchParams] = await Promise.all([
      pageInput.params ?? none,
      pageInput.searchParams ?? none,
    ]);
    path = resolveKey(key, params);
    for (const [name, value] of Object.entries(searchParams)) {
      if (Array.isArray(value)) value.forEach((v) => query.append(name, v));
      else if (value !== undefined) query.set(name, value);
    }
  }
  const pagePath = (await headers()).get('x-pathname');
  if (pagePath) query.set('__path', pagePath);
  const url = `/lending/${area}/views${path ? `/${path}` : ''}`;

  let data: unknown;
  try {
    if (area === 'admin') {
      const session = await getSession();
      if (!session)
        redirect(
          `${appConfig.app.loginPath}?callbackUrl=${encodeURIComponent(pagePath ?? '/admin')}`,
        );
      data = (await backend().as(session.accessToken).get(url, { query })).data;
    } else {
      const token = await readBorrowerToken();
      data = (
        await backend().get(url, {
          query,
          headers: token ? { [BORROWER_SESSION_HEADER]: token } : {},
        })
      ).data;
    }
  } catch (error) {
    if (isApiClientError(error)) {
      if (error.status === 401) redirect(area === 'admin' ? appConfig.app.loginPath : '/connect');
      if (error.status === 403) redirect('/forbidden');
      if (error.status === 404) notFound();
    }
    throw error;
  }

  const view = decodeView(data) as Record<string, unknown>;
  if (typeof view.__redirect === 'string') redirect(view.__redirect);
  if (view.__notFound === true) notFound();
  return view as ViewOf<A, K>;
}
