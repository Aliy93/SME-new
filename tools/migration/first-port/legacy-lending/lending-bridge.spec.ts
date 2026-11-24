/**
 * The seams between the lending code and AppCore: permission codes, view
 * encoding, audit records, error mapping and the endpoint request shape.
 */
import { AppError } from '#core/domain/errors/app-error.js';
import { ErrorCode } from '#core/domain/errors/error-codes.js';
import {
  codesFromMatrix,
  LENDING_PERMISSION_CATALOGUE,
  LENDING_ROLES,
  lendingPermission,
  lendingRoleName,
  matrixFromCodes,
} from './domain/access/permission-codes.js';
import { SUPER_ADMIN_ROLE } from './domain/access/permissions.js';
import { ROLE_PRESETS } from './domain/access/role-presets.js';
import { MODULE_KEYS } from './domain/access/route-permissions.js';
import { ApiError } from './domain/errors.js';
import { toAuditEntry } from './infrastructure/audit-log.js';
import { EndpointRequest } from './presentation/http/endpoint.js';
import { encodeView } from './presentation/views/view-codec.js';

describe('lending permission codes', () => {
  it('has one code per module and action', () => {
    expect(Object.keys(LENDING_PERMISSION_CATALOGUE)).toHaveLength(MODULE_KEYS.length * 5);
    expect(LENDING_PERMISSION_CATALOGUE['lending.loans:approve']).toMatch(
      /Approve changes to Loans/,
    );
    expect(LENDING_PERMISSION_CATALOGUE['lending.notifications.logs:read']).toMatch(
      /Notifications › Delivery log/,
    );
  });

  it('turns a permission matrix into codes and back without loss', () => {
    for (const preset of ROLE_PRESETS) {
      const codes = codesFromMatrix(preset.permissions);
      const back = matrixFromCodes(codes);
      for (const [key, actions] of Object.entries(preset.permissions)) {
        for (const [action, granted] of Object.entries(actions)) {
          expect(Boolean(back[key]?.[action as 'read']), `${preset.name} ${key}:${action}`).toBe(
            Boolean(granted),
          );
        }
      }
    }
  });

  it('reads a wildcard action, and ignores codes that are not lending modules', () => {
    const m = matrixFromCodes([
      'lending.loans:*',
      'lending.made-up:read',
      'users:read',
      'lending.taxes:read',
    ]);
    expect(m.loans).toEqual({
      read: true,
      create: true,
      update: true,
      delete: true,
      approve: true,
    });
    expect(m.taxes).toEqual({ read: true });
    expect(m['made-up']).toBeUndefined();
  });

  it('treats the AppCore super user as the unrestricted lending role', () => {
    expect(lendingRoleName(['*'], ['SUPER_ADMIN'])).toBe(SUPER_ADMIN_ROLE);
    expect(lendingRoleName(['lending.loans:read'], ['LOAN_OFFICER'])).toBe('LOAN_OFFICER');
  });

  it('ships the segregation-of-duties roles as AppCore roles', () => {
    expect(LENDING_ROLES.map((r) => r.code)).toEqual([
      'LOAN_OFFICER',
      'CREDIT_MANAGER',
      'FINANCE',
      'APPROVER',
    ]);
    const approver = LENDING_ROLES.find((r) => r.code === 'APPROVER')!;
    expect(approver.permissions).toContain(lendingPermission('approvals', 'approve'));
    expect(approver.permissions.some((c) => /:(create|update|delete)$/.test(c))).toBe(false);
  });
});

describe('view encoding', () => {
  it('tags dates, decimals and bigints so the page gets the same types back', () => {
    const decimal = {
      d: [1250, 5000000],
      e: 3,
      s: 1,
      toFixed: () => '1250.50',
      isZero: () => false,
    };
    const encoded = encodeView({
      at: new Date('2026-11-10T08:00:00.000Z'),
      amount: decimal,
      seq: 42n,
      rows: [{ when: new Date('2026-01-01T00:00:00.000Z'), skip: undefined }],
      lookup: new Map([['a', 1]]),
    });
    expect(encoded).toEqual({
      at: { $date: '2026-11-10T08:00:00.000Z' },
      amount: { $decimal: '1250.50' },
      seq: { $bigint: '42' },
      rows: [{ when: { $date: '2026-01-01T00:00:00.000Z' } }],
      lookup: { a: 1 },
    });
  });

  it('refuses to send a function', () => {
    expect(() => encodeView({ icon: () => null })).toThrow(/function/);
  });
});

describe('lending audit records', () => {
  it('lands in the AppCore trail with a category, and with credentials redacted', () => {
    const entry = toAuditEntry({
      actorId: 'u1',
      actorName: 'Hanna',
      action: 'REPAYMENT_RECEIVED',
      entity: 'Loan',
      entityId: 'l1',
      details: { amount: '100.00', superAppToken: 'secret', nested: { password: 'x' } },
    });
    expect(entry).toMatchObject({
      actorId: 'u1',
      actorUsername: 'Hanna',
      action: 'REPAYMENT_RECEIVED',
      category: 'FINANCIAL',
      resourceType: 'Loan',
      resourceId: 'l1',
      outcome: 'SUCCESS',
    });
    expect(entry.metadata).toMatchObject({
      actorType: 'ADMIN',
      amount: '100.00',
      superAppToken: '***REDACTED***',
      nested: { password: '***REDACTED***' },
    });
  });

  it('marks failures and system work', () => {
    expect(
      toAuditEntry({ actorId: 'SYSTEM', actorType: 'SYSTEM', action: 'PHONE_LINK_FAILED' }),
    ).toMatchObject({
      outcome: 'FAILURE',
      category: 'SYSTEM',
    });
    expect(
      toAuditEntry({ actorId: '251911', actorType: 'BORROWER', action: 'BORROWER_SESSION_STARTED' })
        .category,
    ).toBe('AUTHENTICATION');
  });
});

describe('lending errors', () => {
  it('map their HTTP status to the AppCore error code and keep their message', () => {
    const conflict = new ApiError(409, 'This loan is already closed.', 'loanId');
    expect(conflict).toBeInstanceOf(AppError);
    expect(conflict.code).toBe(ErrorCode.CONFLICT);
    expect(conflict.message).toBe('This loan is already closed.');
    expect(conflict.details).toEqual({ field: 'loanId' });
    expect(new ApiError(502, 'We could not reach the bank.').code).toBe(
      ErrorCode.EXTERNAL_SERVICE_ERROR,
    );
    // A message written for the caller survives a 5xx (AppCore hides other 5xx messages).
    expect(new ApiError(502, 'We could not reach the bank.').exposeMessage).toBe(true);
    expect(new AppError(ErrorCode.INTERNAL_ERROR).exposeMessage).toBe(false);
  });
});

describe('endpoint request', () => {
  it('reads JSON bodies as a route handler did', async () => {
    const req = new EndpointRequest({
      method: 'post',
      url: 'http://x/api/a?b=1',
      headers: {},
      body: { amount: '5' },
    });
    expect(req.method).toBe('POST');
    expect(await req.text()).toBe('{"amount":"5"}');
    expect(new URL(req.url).searchParams.get('b')).toBe('1');
    expect(
      await new EndpointRequest({ method: 'POST', url: 'http://x', headers: {}, body: {} }).text(),
    ).toBe('');
  });

  it('rebuilds an upload the BFF forwarded as real FormData', async () => {
    const content = Buffer.from('hello').toString('base64');
    const req = new EndpointRequest({
      method: 'POST',
      url: 'http://x',
      headers: {},
      body: {
        __form: {
          fields: { documentTypeId: 't1' },
          files: { file: { name: 'id.pdf', type: 'application/pdf', content } },
        },
      },
    });
    expect(req.headers.get('content-type')).toBe('multipart/form-data');
    const form = await req.formData();
    expect(form.get('documentTypeId')).toBe('t1');
    const file = form.get('file') as File;
    expect(file.name).toBe('id.pdf');
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('hello');
  });
});

describe('change-request payloads', () => {
  it('parse again to the same value, as the checker’s approval does', async () => {
    const { providerSchema, taxRuleSchema } = await import('./application/catalog.js');
    const provider = providerSchema.parse({
      code: 'PRO0001',
      name: 'Lender',
      fundingAccountNo: '',
      collectionAccountNo: '',
    });
    expect(provider.fundingAccountNo).toBeNull();
    expect(providerSchema.parse(JSON.parse(JSON.stringify(provider)))).toEqual(provider);
    const tax = taxRuleSchema.parse({
      name: 'VAT',
      ratePercent: '15',
      appliesToFee: true,
      appliesToInterest: 'on',
      appliesToPenalty: false,
      status: 'ACTIVE',
    });
    expect(taxRuleSchema.parse(JSON.parse(JSON.stringify(tax)))).toEqual(tax);
  });
});
