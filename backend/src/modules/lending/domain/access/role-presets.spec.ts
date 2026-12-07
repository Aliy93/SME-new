import { lendingCheckers, type LendingArea } from './lending-permissions.js';
import { LENDING_ROLES } from './permission-codes.js';

const permissionsOf = (code: string): string[] => {
  const role = LENDING_ROLES.find((r) => r.code === code);
  if (!role) throw new Error(`No role ${code}`);
  return role.permissions;
};

/** The areas whose changes wait for a checker (the checkerPermissions of the lending handlers). */
const CHECKED_AREAS: LendingArea[] = [
  'loans',
  'disbursements',
  'repayments',
  'borrowers',
  'providers',
  'products',
  'credit-scoring',
  'document-types',
  'taxes',
  'accounting',
  'notifications.campaigns',
];

describe('the Approver role', () => {
  const approver = permissionsOf('APPROVER');

  it.each(CHECKED_AREAS)('may decide every change of %s', (area) => {
    expect(approver).toEqual(expect.arrayContaining(['approvals:approve', ...lendingCheckers(area)]));
  });

  it('asks for nothing: it creates, changes and deletes nothing', () => {
    expect(approver.filter((p) => /:(create|update|delete|manage)$/.test(p))).toEqual([]);
  });

  it('reads the settings but does not seem to decide them: that takes settings:manage', () => {
    expect(approver).toContain('settings:read');
    expect(approver).not.toContain('lending.settings:approve');
    expect(approver).not.toContain('settings:manage');
  });
});

it('keeps a borrower’s identity to the Approver: no other lending role asks for it or decides it', () => {
  const others = LENDING_ROLES.filter((r) => r.code !== 'APPROVER');
  expect(others.length).toBeGreaterThan(2);
  for (const role of others) {
    expect(role.permissions, role.code).not.toContain('lending.borrowers:update');
    expect(role.permissions, role.code).not.toContain('lending.borrowers:approve');
  }
});

describe('the Finance role', () => {
  const finance = permissionsOf('FINANCE');

  it('runs the daily accrual batch, as the accounting page says platform finance staff may', () => {
    expect(finance).toContain('lending.accounting:update');
  });

  it('still only asks for money to move: someone else approves', () => {
    expect(finance).toEqual(expect.arrayContaining(['lending.accounting:read', 'lending.accounting:create']));
    expect(finance.filter((p) => p.endsWith(':approve'))).toEqual([]);
    expect(finance).not.toContain('lending.accounting:delete');
  });
});
