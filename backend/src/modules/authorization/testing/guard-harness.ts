import type { ExecutionContext } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { vi } from 'vitest';
import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import { AuthorizationService } from '../application/authorization.service.js';
import type { ScopePolicy } from '../application/scope-policy.js';
import { PermissionsGuard } from '../presentation/permissions.guard.js';

/**
 * Test helpers: run the real PermissionsGuard against a real controller's
 * decorator metadata, as Nest does before every call (unit tests only; the
 * build leaves `testing/` folders out).
 */

type Controller = abstract new (...args: never[]) => object;

/** A staff session holding exactly these permission codes. */
export function staffPrincipal(
  permissions: readonly string[],
  attributes: Record<string, string | null> = {},
): Principal {
  return {
    userId: 'staff-1',
    username: 'staff',
    sessionId: 'session-1',
    roles: ['STAFF'],
    permissions,
    attributes,
    mfaVerified: false,
    authMethod: 'password',
  };
}

/** The controller's endpoint methods (the ones with an HTTP verb), by name. */
export function endpointMethods(controller: Controller): string[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter(
    (name) =>
      name !== 'constructor' &&
      typeof proto[name] === 'function' &&
      Reflect.getMetadata(METHOD_METADATA, proto[name] as object) !== undefined,
  );
}

/** True when the guard lets the call reach the handler, false when it answers 403. */
export function guardAllows(
  controller: Controller,
  method: string,
  principal: Principal,
  policies: readonly ScopePolicy[] = [],
): boolean {
  const authz = new AuthorizationService({ record: vi.fn().mockResolvedValue(undefined) });
  for (const policy of policies) authz.registerPolicy(policy);
  const guard = new PermissionsGuard(new Reflector(), authz);
  const handler = (controller.prototype as Record<string, unknown>)[method];
  if (typeof handler !== 'function')
    throw new Error(`${controller.name}.${method} is not a method`);
  const context = {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ principal }) }),
  } as unknown as ExecutionContext;
  try {
    return guard.canActivate(context);
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}
