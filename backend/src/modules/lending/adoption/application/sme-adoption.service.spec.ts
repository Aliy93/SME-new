import type { LegacyStaff } from './ports/adoption-store.port.js';
import { SmeAdoption } from './sme-adoption.service.js';

const legacy = (
  id: string,
  email: string,
  role: string,
  providerId: string | null = null,
  phoneNumber = '+251 911 22 33 44',
): LegacyStaff => ({
  id,
  fullName: email,
  email,
  phoneNumber,
  passwordHash: '$2b$10$hash',
  passwordChangeRequired: false,
  status: 'ACTIVE',
  providerId,
  lastLoginAt: null,
  updatedAt: new Date(0),
  role: { name: role, description: null, permissions: '{}' },
});

function store(overrides: Record<string, unknown> = {}) {
  const phones = new Map<string, string>([['251911000001', 'b-1']]);
  const fake = {
    borrowers: () =>
      Promise.resolve([
        { id: 'b-1', phoneNumber: '251911000001' },
        { id: 'b-2', phoneNumber: '251911000002' },
        { id: 'b-3', phoneNumber: '251911000003' },
      ]),
    phoneOwner: (phone: string) => Promise.resolve(phones.get(phone) ?? (phone === '251911000003' ? 'b-9' : null)),
    recordRegistrationPhone: vi.fn((id: string, phone: string) => {
      phones.set(phone, id);
      return Promise.resolve();
    }),
    legacyStaff: () =>
      Promise.resolve([
        legacy('s-1', 'Abebe.K@nib.et', 'Loan Officer', 'prov-1'),
        legacy('s-2', 'tigist@nib.et', 'Super Admin'),
        legacy('s-3', 'moved@nib.et', 'Auditor'),
      ]),
    userMovedFrom: (marker: string) => Promise.resolve(marker === 'sme-l:s-3'),
    userByEmail: (email: string) => Promise.resolve(email === 'tigist@nib.et' ? { id: 'u-7', username: 'tigist' } : null),
    usernameTaken: (name: string) => Promise.resolve(name === 'abebe.k'),
    roleId: (code: string) => Promise.resolve(`role-${code}`),
    createRole: vi.fn(() => Promise.resolve('role-new')),
    moveStaff: vi.fn(() => Promise.resolve()),
    pendingLegacyChanges: () => Promise.resolve(2),
    ...overrides,
  };
  return fake;
}

const adoption = (s: ReturnType<typeof store>) => new SmeAdoption(s as never, {} as never);

describe('putting borrowers’ numbers into their phone history', () => {
  it('adds the missing ones, counts those present, and reports numbers held by someone else', async () => {
    const s = store();
    expect(await adoption(s).backfillPhones()).toEqual({ added: 1, present: 2, conflicts: ['251911000003'] });
    expect(s.recordRegistrationPhone).toHaveBeenCalledWith('b-2', '251911000002');
  });

  it('adds nothing the second time', async () => {
    const s = store();
    await adoption(s).backfillPhones();
    expect((await adoption(s).backfillPhones()).added).toBe(0);
  });
});

describe('moving SME staff to AppCore users', () => {
  it('reports on a dry run what would happen, and writes nothing', async () => {
    const s = store();
    const result = await adoption(s).migrateStaff({ dryRun: true });
    expect(result).toMatchObject({ found: 3, moved: 0, skipped: 1, pendingLegacyChanges: 2 });
    expect(result.lines).toEqual([
      // Staff sign in with their mobile number.
      expect.objectContaining({
        username: '0911223344',
        role: 'LOAN_OFFICER',
        providerScoped: true,
        joinsExisting: false,
      }),
      // Same e-mail as an AppCore account: joins it, keeping its username.
      expect.objectContaining({ username: 'tigist', role: 'SUPER_ADMIN', joinsExisting: true }),
    ]);
    expect(s.moveStaff).not.toHaveBeenCalled();
    expect(s.createRole).not.toHaveBeenCalled();
  });

  it('names an account from its e-mail when its number cannot sign it in', async () => {
    const s = store({
      legacyStaff: () =>
        Promise.resolve([
          legacy('s-4', 'Abebe.K@nib.et', 'Loan Officer', null, '0111223344'), // a landline
          legacy('s-5', 'kebede@nib.et', 'Loan Officer'), // the number signs someone else in
        ]),
      usernameTaken: (name: string) => Promise.resolve(name === 'abebe.k' || name === '0911223344'),
    });
    const result = await adoption(s).migrateStaff({ dryRun: true });
    // The e-mail's name is taken: the next free one is used.
    expect(result.lines.map((l) => l.username)).toEqual(['abebe.k2', 'kebede']);
  });

  it('keeps the number in the form staff sign in with', async () => {
    const s = store();
    await adoption(s).migrateStaff({ dryRun: false });
    expect(s.moveStaff).toHaveBeenCalledWith(
      expect.objectContaining({
        username: '0911223344',
        legacy: expect.objectContaining({ phoneNumber: '0911223344' }),
      }),
    );
  });

  it('moves each account once, with its role', async () => {
    const s = store();
    const result = await adoption(s).migrateStaff({ dryRun: false });
    expect(result.moved).toBe(2);
    expect(s.moveStaff).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'tigist', existingUserId: 'u-7', roleId: 'role-SUPER_ADMIN', marker: 'sme-l:s-2' }),
    );
  });

  it('stops when a built-in role is missing, until permissions:sync has run', async () => {
    const s = store({ roleId: () => Promise.resolve(null) });
    await expect(adoption(s).migrateStaff({ dryRun: true })).rejects.toMatchObject({ status: 409 });
  });
});
