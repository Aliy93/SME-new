import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { SYSTEM_ROLES } from '#modules/authorization/domain/permission-catalogue.js';
import { guardAllows, staffPrincipal } from '#modules/authorization/testing/guard-harness.js';
import { ApprovalUseCases } from '../application/approval.use-cases.js';
import { APPROVAL_POLICY_READERS, ApprovalsController } from './approvals.controller.js';

/*
 * Broken access control (CWE-285): the approval policy (every four-eyes action
 * and the permissions of its checkers) and the pending badges of any record
 * answered every signed-in member of staff, a role that grants nothing included.
 */

const C = ApprovalsController;
const holding = (role: string) => staffPrincipal(SYSTEM_ROLES[role]!.permissions);
const nothing = staffPrincipal([]);

describe('the approvals endpoints', () => {
  it('keep the policy from staff without a screen that shows it', () => {
    expect(guardAllows(C, 'policy', nothing)).toBe(false);
    expect(guardAllows(C, 'policy', holding('USER'))).toBe(false);
  });

  it.each(APPROVAL_POLICY_READERS)('show the policy to %s', (permission) => {
    expect(guardAllows(C, 'policy', staffPrincipal([permission]))).toBe(true);
  });

  it('keep the pending badges from staff who list no such records', () => {
    expect(guardAllows(C, 'pending', nothing)).toBe(false);
    expect(guardAllows(C, 'pending', holding('USER'))).toBe(false);
    expect(guardAllows(C, 'pending', holding('ADMIN'))).toBe(true);
    expect(guardAllows(C, 'pending', holding('AUDITOR'))).toBe(true);
  });

  it('leave the caller’s own views open: they list what the caller made or may decide', () => {
    for (const method of ['list', 'summary', 'get', 'cancel']) {
      expect(guardAllows(C, method, nothing), method).toBe(true);
    }
  });

  it('let only approvers decide', () => {
    for (const method of ['approve', 'reject']) {
      expect(guardAllows(C, method, nothing), method).toBe(false);
      expect(guardAllows(C, method, staffPrincipal(['approvals:read'])), method).toBe(false);
      expect(guardAllows(C, method, staffPrincipal(['approvals:approve'])), method).toBe(true);
    }
  });
});

describe('the pending badges of a record type', () => {
  const record = vi.fn().mockResolvedValue(undefined);
  const useCases = new ApprovalUseCases(
    { pendingResourceIds: () => Promise.resolve(new Map([['x', 'apr-1']])) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    new AuthorizationService({ record }),
    {} as never,
  );

  it('are for those who list that type', async () => {
    await expect(useCases.pendingFor(staffPrincipal(['roles:read']), 'Role', ['x'])).resolves.toEqual(
      new Map([['x', 'apr-1']]),
    );
    await expect(useCases.pendingFor(staffPrincipal(['approvals:read']), 'Loan', ['x'])).resolves.toBeDefined();
  });

  it('are refused, and the refusal recorded, for another type', async () => {
    for (const type of ['User', 'Loan', 'PaymentIntent', 'Anything']) {
      await expect(useCases.pendingFor(staffPrincipal(['roles:read']), type, ['x'])).rejects.toThrow(ForbiddenError);
    }
    expect(record).toHaveBeenCalledTimes(4);
  });
});
