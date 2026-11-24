import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppError, ForbiddenError } from '#core/domain/errors/app-error.js';
import { ErrorCode } from '#core/domain/errors/error-codes.js';
import { RequestContext } from '#core/infrastructure/context/request-context.js';
import { ApiResult } from '#core/presentation/http/api-response.js';
import { hasPermission, SUPER_ADMIN_ROLE } from '../domain/access/permissions.js';
import {
  findAdminRoute,
  isSelfGuardedAdminApi,
  moduleKeyFor,
  moduleKeyForApiPath,
  PERMISSION_EXEMPT_ROUTES,
} from '../domain/access/route-permissions.js';
import { encodeView } from './views/view-codec.js';
import { ViewNotFound, ViewRedirect, type ViewLoader } from './views/view-context.js';
import { VIEW_ROUTES } from './views/views.generated.js';
import { codeFor } from '../domain/errors.js';
import type { SessionUser } from '../domain/types.js';
import { ENDPOINT_ROUTES } from './endpoints/routes.generated.js';
import { runLendingCall, type LendingCall } from './http/call-context.js';
import { EndpointRequest, EndpointResponse, type EndpointModule } from './http/endpoint.js';

/** Header the BFF uses for the borrower session token it keeps in its cookie. */
export const BORROWER_SESSION_HEADER = 'x-lending-borrower-session';
/**
 * Header the BFF uses to pass on an `Authorization` header it received from a
 * machine caller (the payment gateway's signature, a super-app token). The
 * real `Authorization` header belongs to AppCore's staff token.
 */
export const FORWARDED_AUTHORIZATION_HEADER = 'x-lending-authorization';

export type EndpointArea = 'admin' | 'app' | 'cron' | 'payment';

interface CompiledRoute {
  segments: string[];
  staticCount: number;
  module: EndpointModule;
}

type Method = keyof EndpointModule;

/**
 * Runs lending endpoints for the lending controllers.
 *
 * An endpoint is a function per HTTP method in `presentation/endpoints/**`
 * (the route table is generated from the files). The dispatcher finds the
 * endpoint for a path, applies the module guard for staff calls, runs it with
 * the call context, and turns its response into AppCore's result:
 *
 *   JSON            → ApiResult (standard envelope)
 *   file / CSV      → ApiResult { file: { filename, contentType, content } } (base64, as AppCore documents do)
 *   error response  → AppError with the matching error code (standard error envelope)
 */
@Injectable()
export class EndpointDispatcher {
  private readonly routes: CompiledRoute[] = ENDPOINT_ROUTES.map(([pattern, module]) => {
    const segments = pattern.split('/');
    return {
      segments,
      staticCount: segments.filter((s) => !s.startsWith(':')).length,
      module,
    };
  }).sort((a, b) => b.staticCount - a.staticCount);

  private readonly views = VIEW_ROUTES.map(([area, key, load]) => {
    const segments = key ? key.split('/') : [];
    return {
      area,
      key,
      load,
      segments,
      staticCount: segments.filter((s) => !s.startsWith(':')).length,
    };
  }).sort((a, b) => b.staticCount - a.staticCount);

  async run(area: EndpointArea, req: Request, staff?: SessionUser): Promise<ApiResult<unknown>> {
    const path = this.pathOf(area, req);
    if ((area === 'admin' || area === 'app') && path.startsWith(`${area}/views/`)) {
      return this.runView(area, path.slice(`${area}/views/`.length), req, staff);
    }
    if (area === 'admin' && path === 'admin/views') return this.runView(area, '', req, staff);
    const match = this.match(path);
    if (!match) throw new AppError(ErrorCode.ROUTE_NOT_FOUND);
    // Guard before revealing which methods exist.
    if (area === 'admin') this.guardModule(path, staff);
    const handler = match.module[req.method.toUpperCase() as Method];
    if (!handler) throw new AppError(ErrorCode.METHOD_NOT_ALLOWED);

    const context = RequestContext.get();
    const call: LendingCall = {
      staff,
      borrowerToken: this.header(req, BORROWER_SESSION_HEADER),
      ipAddress: context?.ipAddress ?? null,
      userAgent: context?.userAgent ?? null,
    };
    const request = this.toEndpointRequest(area, path, req);
    const outcome = await runLendingCall(call, () =>
      Promise.resolve(handler(request, { params: Promise.resolve(match.params) })),
    );
    return this.toResult(outcome, call);
  }

  /**
   * Runs a page view (the data half of a console or borrower page). Views are
   * read-only and called by the BFF's server components, never by the browser.
   *
   *   GET /lending/admin/views/loans/<id>?status=…        page `/admin/loans/[id]`
   *   GET /lending/admin/views/reports/~AgingTab?__props=  an async component on a page
   */
  private async runView(
    area: 'admin' | 'app',
    rest: string,
    req: Request,
    staff: SessionUser | undefined,
  ): Promise<ApiResult<unknown>> {
    if (req.method.toUpperCase() !== 'GET') throw new AppError(ErrorCode.METHOD_NOT_ALLOWED);
    const parts = rest.split('/').filter(Boolean);
    const match = this.matchView(area, parts);
    if (!match) throw new AppError(ErrorCode.ROUTE_NOT_FOUND);

    const query = this.queryOf(req);
    const pagePath = `/${[area === 'admin' ? 'admin' : '', ...parts.filter((p) => !p.startsWith('~'))].filter(Boolean).join('/')}`;
    if (area === 'admin') this.guardPage(pagePath, staff);

    let input: unknown;
    if (match.key.includes('~')) {
      const props = this.parseProps(query['__props']);
      // A provider-scoped member never reads another provider's figures.
      if (
        staff?.providerId &&
        typeof props['providerId'] === 'string' &&
        props['providerId'] !== staff.providerId
      ) {
        throw new AppError(ErrorCode.NOT_FOUND);
      }
      input = props;
    } else {
      const { __path: _path, __props: _props, ...searchParams } = query;
      input = {
        params: Promise.resolve(match.params),
        searchParams: Promise.resolve(searchParams),
      };
    }

    const context = RequestContext.get();
    const call: LendingCall = {
      staff,
      borrowerToken: this.header(req, BORROWER_SESSION_HEADER),
      ipAddress: context?.ipAddress ?? null,
      userAgent: context?.userAgent ?? null,
      pagePath: typeof query['__path'] === 'string' ? query['__path'] : pagePath,
    };
    let data: unknown;
    try {
      data = await runLendingCall(call, () => match.load(input));
    } catch (error) {
      if (error instanceof ViewRedirect) data = { __redirect: error.location };
      else if (error instanceof ViewNotFound) data = { __notFound: true };
      else throw error;
    }
    return new ApiResult(encodeView(data));
  }

  private parseProps(raw: string | string[] | undefined): Record<string, unknown> {
    try {
      const value: unknown = JSON.parse(typeof raw === 'string' ? raw : '{}');
      if (value && typeof value === 'object' && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch {
      // fall through
    }
    throw new AppError(ErrorCode.BAD_REQUEST);
  }

  private matchView(
    area: 'admin' | 'app',
    parts: string[],
  ): { key: string; load: ViewLoader; params: Record<string, string> } | null {
    for (const view of this.views) {
      if (view.area !== area || view.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const ok = view.segments.every((segment, i) => {
        const actual = parts[i]!;
        if (segment.startsWith(':')) {
          try {
            params[segment.slice(1)] = decodeURIComponent(actual);
            return !actual.startsWith('~');
          } catch {
            return false;
          }
        }
        return segment === actual;
      });
      if (ok) return { key: view.key, load: view.load, params };
    }
    return null;
  }

  /** The page guard the SME proxy applied: module `read` right, plus any role constraint. */
  private guardPage(pagePath: string, staff: SessionUser | undefined): void {
    if (!staff) throw new ForbiddenError();
    // The console shell (notices around every page) is for any signed-in staff member.
    if (pagePath === '/admin/_shell') return;
    if (PERMISSION_EXEMPT_ROUTES.includes(pagePath) || staff.role === SUPER_ADMIN_ROLE) return;
    const route = findAdminRoute(pagePath);
    if (!route || !hasPermission(staff, moduleKeyFor(route.label), 'read'))
      throw new ForbiddenError();
    if (
      route.roles?.length &&
      !route.roles.some((r) => r.toLowerCase() === staff.role.toLowerCase())
    ) {
      throw new ForbiddenError();
    }
  }

  private queryOf(req: Request): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    const search = req.originalUrl.includes('?')
      ? req.originalUrl.slice(req.originalUrl.indexOf('?') + 1)
      : '';
    for (const [key, value] of new URLSearchParams(search)) {
      const existing = out[key];
      if (existing === undefined) out[key] = value;
      else out[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
    }
    return out;
  }

  /** Deny by default: an admin endpoint outside the module map is not reachable. */
  private guardModule(path: string, staff: SessionUser | undefined): void {
    if (!staff) throw new ForbiddenError();
    const apiPath = `/api/${path}`;
    if (isSelfGuardedAdminApi(apiPath)) return;
    const moduleKey = moduleKeyForApiPath(apiPath);
    if (!moduleKey || !hasPermission(staff, moduleKey, 'read')) throw new ForbiddenError();
  }

  private pathOf(area: EndpointArea, req: Request): string {
    const raw: unknown = (req.params as Record<string, unknown>)['path'];
    const rest = Array.isArray(raw)
      ? raw.map(String).join('/')
      : typeof raw === 'string'
        ? raw
        : '';
    const tail = rest.replace(/^\/+|\/+$/g, '');
    return tail ? `${area}/${tail}` : area;
  }

  private match(path: string): { module: EndpointModule; params: Record<string, string> } | null {
    const parts = path.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i += 1) {
        const expected = route.segments[i]!;
        const actual = parts[i]!;
        if (expected.startsWith(':')) {
          try {
            params[expected.slice(1)] = decodeURIComponent(actual);
          } catch {
            ok = false;
          }
        } else if (expected !== actual) {
          ok = false;
        }
        if (!ok) break;
      }
      if (ok) return { module: route.module, params };
    }
    return null;
  }

  private header(req: Request, name: string): string | null {
    const value = req.headers[name];
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  }

  private toEndpointRequest(area: EndpointArea, path: string, req: Request): EndpointRequest {
    const query = req.originalUrl.includes('?')
      ? req.originalUrl.slice(req.originalUrl.indexOf('?'))
      : '';
    const headers: Record<string, string | string[] | undefined> = { ...req.headers };
    // Endpoints never see AppCore's own credentials; a machine caller's
    // Authorization header arrives under its forwarding name.
    delete headers['authorization'];
    delete headers[BORROWER_SESSION_HEADER];
    const forwarded = this.header(req, FORWARDED_AUTHORIZATION_HEADER);
    if (forwarded && area !== 'admin') headers['authorization'] = forwarded;
    delete headers[FORWARDED_AUTHORIZATION_HEADER];
    return new EndpointRequest({
      method: req.method,
      url: `http://lending.internal/api/${path}${query}`,
      headers,
      body: req.body as unknown,
    });
  }

  private toResult(outcome: unknown, call: LendingCall): ApiResult<unknown> {
    const meta =
      call.borrowerSession === undefined
        ? undefined
        : {
            borrowerSession: call.borrowerSession
              ? {
                  token: call.borrowerSession.token,
                  expiresAt: call.borrowerSession.expiresAt.toISOString(),
                }
              : null,
          };

    if (!(outcome instanceof EndpointResponse)) {
      return new ApiResult(outcome ?? null, null, meta);
    }
    if (outcome.status >= 400) throw this.toError(outcome);

    const status = outcome.status === 200 ? undefined : outcome.status;
    if (outcome.kind === 'json') return new ApiResult(outcome.body, null, meta, status);

    const disposition = outcome.headers.get('content-disposition') ?? '';
    const filename = /filename="([^"]*)"/.exec(disposition)?.[1] ?? 'download';
    const content =
      typeof outcome.body === 'string'
        ? Buffer.from(outcome.body, 'utf8')
        : Buffer.from((outcome.body as Uint8Array | null) ?? new Uint8Array());
    return new ApiResult(
      {
        file: {
          filename,
          contentType: outcome.headers.get('content-type') ?? 'application/octet-stream',
          content: content.toString('base64'),
          size: content.byteLength,
        },
      },
      null,
      { ...meta, download: true },
      status,
    );
  }

  /** An endpoint's error response (`{ error, field?, … }` with a status) as an AppError. */
  private toError(response: EndpointResponse): AppError {
    const body =
      response.kind === 'json' && response.body && typeof response.body === 'object'
        ? (response.body as Record<string, unknown>)
        : {};
    const { error, message, ...details } = body;
    const text =
      typeof error === 'string' ? error : typeof message === 'string' ? message : undefined;
    return new AppError(codeFor(response.status), {
      message: text,
      details: Object.keys(details).length ? details : undefined,
      exposeMessage: text !== undefined,
    });
  }
}
