import type { Principal } from '#core/application/security/principal.js';
import { StaffAccess } from './staff-access.js';
import { assertWholeProvider, isConfined, WITHHELD_PERMISSIONS } from './staff-scope.js';

const BRANCH_OF: Record<string, string | null> = { abebe: 'ADD01', sara: 'ADD02', kebede: 'BHD01', new: null };

const access = new StaffAccess(
  {
    branches: () =>
      Promise.resolve([
        { code: 'ADD01', name: 'Bole', district: 'AA', active: true },
        { code: 'ADD02', name: 'Piassa', district: 'AA', active: false },
        { code: 'BHD01', name: 'Bahir Dar', district: 'AM', active: true },
      ]),
    districts: () => Promise.resolve([]),
  },
  { borrowerBranch: (id: string) => Promise.resolve(BRANCH_OF[id] ?? null) } as never,
);

const staff = (attributes: Record<string, string | null>) => ({ userId: 'u', attributes }) as unknown as Principal;
const everywhere = staff({ providerId: null, lendingUnits: null });
const bole = staff({ lendingUnits: 'BRANCH:ADD01' });
const addis = staff({ lendingUnits: 'DISTRICT:AA' });
const lender = staff({ providerId: 'p1', lendingUnits: 'BRANCH:ADD01' });

describe('what a person may see', () => {
  it('is every branch without units, their branches with them, and nothing when the district has none', async () => {
    expect(await access.scopeOf(everywhere)).toEqual({ providerId: null, branches: null });
    expect(await access.scopeOf(bole)).toEqual({ providerId: null, branches: ['ADD01'] });
    expect(await access.scopeOf(addis)).toEqual({ providerId: null, branches: ['ADD01', 'ADD02'] });
    expect(await access.scopeOf(lender)).toEqual({ providerId: 'p1', branches: ['ADD01'] });
    expect(await access.scopeOf(staff({ lendingUnits: 'DISTRICT:XX' }))).toEqual({ providerId: null, branches: [] });
    expect(await access.scopeOf(staff({ lendingUnits: 'not a unit' }))).toEqual({ providerId: null, branches: [] });
  });

  it('is decided by the borrower’s home branch; without one, only staff of every branch see them', async () => {
    const sees = async (who: Principal) => {
      const out: string[] = [];
      for (const id of Object.keys(BRANCH_OF)) if (await access.seesBorrower(who, id)) out.push(id);
      return out;
    };
    expect(await sees(everywhere)).toEqual(['abebe', 'sara', 'kebede', 'new']);
    expect(await sees(bole)).toEqual(['abebe']);
    expect(await sees(addis)).toEqual(['abebe', 'sara']);
  });

  it('answers 404 for another branch, and for another provider in the right branch', async () => {
    const asked = (who: Principal, providerId: string, borrowerId: string) =>
      access.assertRecord(who, { providerId, borrowerId }, 'Loan');
    await expect(asked(bole, 'p1', 'kebede')).rejects.toMatchObject({ status: 404, message: 'Loan not found.' });
    await expect(asked(lender, 'p2', 'abebe')).rejects.toMatchObject({ status: 404 });
    await expect(asked(lender, 'p1', 'sara')).rejects.toMatchObject({ status: 404 });
    await expect(asked(lender, 'p1', 'abebe')).resolves.toBeUndefined();
  });

  it('puts a request about a loan in its provider, its branch and the branch’s district', async () => {
    expect(await access.requestScope({ providerId: 'p1', borrowerId: 'sara' })).toEqual({
      providerId: 'p1',
      lendingUnits: ['BRANCH:ADD02', 'DISTRICT:AA'],
    });
    expect(await access.requestScope({ providerId: 'p1', borrowerId: 'new' })).toEqual({
      providerId: 'p1',
      lendingUnits: [],
    });
    expect(await access.requestScope(null)).toEqual({ providerId: null, lendingUnits: [] });
  });

  it('never is a provider as a whole for staff of some branches', () => {
    expect(() => assertWholeProvider(lender, 'p1')).toThrow('some of them only');
    expect(() => assertWholeProvider(staff({ providerId: 'p1' }), 'p1')).not.toThrow();
    expect(() => assertWholeProvider(staff({ providerId: 'p1' }), 'p2')).toThrow('not found');
    expect([everywhere, bole, staff({ providerId: 'p1' })].map(isConfined)).toEqual([false, true, true]);
  });

  it('never is the audit trail, other people’s accounts and roles, or the list of branches', () => {
    for (const permission of ['audit:read', 'users:update', 'roles:update', 'reference-data:manage']) {
      expect(WITHHELD_PERMISSIONS).toContain(permission);
    }
  });
});
