import { DEMO_PHONES } from '../prisma/demo-accounts.js';
import { unique, uniquePhone, useApi, type ApiClient } from './support/api.js';

// User and role administration, and the maker–checker flow that guards role
// changes and user deletion: admin makes, useradmin checks (and vice versa).

const api = useApi();
const PASSWORD = 'Kx9#mPq2Lw!7';

interface User {
  id: string;
  username: string;
  email: string;
  phoneNumber: string | null;
  version: number;
  status: string;
  roles: string[];
  deletedAt: string | null;
}
interface Role {
  id: string;
  code: string;
  version: number;
  permissions: string[];
}
interface Ticket {
  approvalId: string;
  status: 'PENDING';
}
interface Approval {
  id: string;
  status: string;
  canDecide: boolean;
  canCancel: boolean;
}

let admin: ApiClient;
let checker: ApiClient;
let auditor: ApiClient;

beforeAll(async () => {
  admin = await api.as('admin');
  checker = await api.as('useradmin');
  auditor = await api.as('auditor');
});

const idempotent = () => ({ 'idempotency-key': crypto.randomUUID() });

async function createUser(overrides: Record<string, unknown> = {}) {
  const name = unique('usr.');
  const reply = await admin.post<User>(
    '/api/v1/users',
    {
      email: `${name}@example.com`,
      fullName: 'Managed User',
      // Staff sign in with their mobile number.
      phoneNumber: uniquePhone(),
      branchCode: 'HQ',
      password: PASSWORD,
      roles: ['USER'],
      ...overrides,
    },
    idempotent(),
  );
  expect(reply.status).toBe(201);
  return reply.body.data;
}

describe('users', () => {
  it('lists, searches, filters, sorts and pages users', async () => {
    const all = await admin.get<User[]>('/api/v1/users?page=1&pageSize=5&sort=-createdAt');
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(5);
    expect(all.body.meta?.pagination?.totalItems).toBeGreaterThan(5);

    const filtered = await admin.get<User[]>(
      '/api/v1/users?search=admin&filter[status]=in:ACTIVE,LOCKED&filter[mfaEnabled]=false&sort=username:asc',
    );
    expect(filtered.status).toBe(200);

    const bad = await admin.get('/api/v1/users?sort=passwordHash');
    expect(bad.status).toBe(400);
    expect((await auditor.post('/api/v1/users', {}, idempotent())).status).toBe(403);
  });

  it('places accounts only in open branches on the list of branches', async () => {
    const nowhere = await admin.post(
      '/api/v1/users',
      {
        phoneNumber: uniquePhone(),
        email: `${unique('nowhere.')}@example.com`,
        fullName: 'Nowhere User',
        password: PASSWORD,
        branchCode: 'NOWHERE',
        roles: ['USER'],
      },
      idempotent(),
    );
    expect(nowhere.status).toBe(400);
    // A move to such a branch is refused when asked, not when approved.
    const user = await createUser();
    const move = await admin.patch(
      `/api/v1/users/${user.id}`,
      { version: user.version, branchCode: 'NOWHERE' },
      { 'x-change-reason': 'Moved' },
    );
    expect(move.status).toBe(400);
  });

  it('creates a user once per idempotency key and refuses duplicates', async () => {
    const name = unique('idem.');
    const body = {
      phoneNumber: uniquePhone(),
      email: `${name}@example.com`,
      fullName: 'Idempotent User',
      password: PASSWORD,
      roles: ['USER'],
    };
    const key = { 'idempotency-key': crypto.randomUUID() };
    const first = await admin.post<User>('/api/v1/users', body, key);
    const replay = await admin.post<User>('/api/v1/users', body, key);
    expect(first.status).toBe(201);
    expect(replay.body.data.id).toBe(first.body.data.id);

    const missingKey = await admin.post('/api/v1/users', body);
    expect(missingKey.status).toBe(400);
    const duplicate = await admin.post('/api/v1/users', body, idempotent());
    expect(duplicate.status).toBe(409);
    const invalid = await admin.post(
      '/api/v1/users',
      { ...body, phoneNumber: '0111223344' },
      idempotent(),
    );
    expect(invalid.status).toBe(400);
    // Usernames are gone: the mobile number is the sign-in name.
    const named = await admin.post('/api/v1/users', { ...body, username: 'someone' }, idempotent());
    expect(named.status).toBe(400);
  });

  it('views, updates, locks, resets and signs a user out', async () => {
    const user = await createUser();
    const viewed = await admin.get<User>(`/api/v1/users/${user.id}`);
    expect(viewed.body.data.username).toBe(user.username);
    expect((await admin.get(`/api/v1/users/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await admin.get('/api/v1/users/not-a-uuid')).status).toBe(400);

    // A change of what the account may do waits for a second person.
    const requested = await admin.patch<Ticket>(`/api/v1/users/${user.id}`, {
      version: user.version,
      fullName: 'Updated User',
      roles: ['USER', 'AUDITOR'],
      branchCode: null,
    });
    expect(requested.status).toBe(202);
    const approved = await checker.post<Approval>(
      `/api/v1/approvals/${requested.body.data.approvalId}/approve`,
      {},
    );
    expect(approved.body.data.status).toBe('APPROVED');
    const updated = (await admin.get<User>(`/api/v1/users/${user.id}`)).body.data;
    expect(updated.roles.sort()).toEqual(['AUDITOR', 'USER']);

    // Locking does not: the console sends the whole form, with only the status changed.
    const locked = await admin.patch<User>(`/api/v1/users/${user.id}`, {
      version: updated.version,
      fullName: 'Updated User',
      roles: ['USER', 'AUDITOR'],
      status: 'LOCKED',
      branchCode: null,
    });
    expect(locked.status).toBe(200);
    expect(locked.body.data.status).toBe('LOCKED');
    const stale = await admin.patch(`/api/v1/users/${user.id}`, {
      version: user.version,
      fullName: 'Stale',
    });
    expect(stale.status).toBe(409);

    expect((await admin.post(`/api/v1/users/${user.id}/unlock`)).status).toBeLessThan(300);
    const reset = await admin.post(`/api/v1/users/${user.id}/reset-password`, {
      newPassword: 'Zt4$rNb8Vq@3',
    });
    expect(reset.status).toBeLessThan(300);
    const terminated = await admin.post<{ terminated: number }>(
      `/api/v1/users/${user.id}/sessions/terminate`,
    );
    expect(terminated.status).toBeLessThan(300);
  });

  it('keeps an administrator away from accounts that hold more than they do', async () => {
    const list = await admin.get<User[]>('/api/v1/users?search=admin&pageSize=50');
    const root = list.body.data.find((u) => u.email === 'admin@nib.et')!;
    const officer = await createUser({ roles: ['LOAN_OFFICER'] });
    for (const target of [root, officer]) {
      const reset = await checker.post(`/api/v1/users/${target.id}/reset-password`, {
        newPassword: 'Zt4$rNb8Vq@3',
      });
      expect(reset.status).toBe(403);
      const email = await checker.patch(`/api/v1/users/${target.id}`, {
        version: target.version,
        email: `${unique('taken.')}@example.com`,
      });
      expect(email.status).toBe(403);
      const scope = await checker.put(`/api/v1/lending/staff-scopes/${target.id}`, { providerId: null });
      expect(scope.status).toBe(403);
    }
    const remove = await checker.delete(`/api/v1/users/${root.id}?version=${root.version}`);
    expect(remove.status).toBe(403);
    const lockRoot = await checker.patch(`/api/v1/users/${root.id}`, { version: root.version, status: 'LOCKED' });
    expect(lockRoot.status).toBe(403);

    // Every refusal is on record. The entry is written after the 403 goes out
    // (a refusal never waits for its audit write), so it may take a moment.
    const deniedByChecker = async () => {
      const denied = await admin.get<Array<{ action: string; actorUsername: string; resourceId: string }>>(
        `/api/v1/audit-logs?filter[action]=AUTHZ_DENIED&filter[resourceId]=${officer.id}&pageSize=20`,
      );
      expect(denied.status).toBe(200);
      return denied.body.data.filter((r) => r.actorUsername === DEMO_PHONES.useradmin).length;
    };
    await vi.waitFor(async () => expect(await deniedByChecker()).toBeGreaterThanOrEqual(2), {
      timeout: 5_000,
      interval: 100,
    });

    // Containment stays possible: disabling the officer takes effect at once.
    const disabled = await checker.patch<User>(`/api/v1/users/${officer.id}`, {
      version: officer.version,
      status: 'DISABLED',
    });
    expect(disabled.status).toBe(200);
    expect(disabled.body.data.status).toBe('DISABLED');
  });

  it('lets an administrator change anyone’s roles but a Super Admin’s, once a second person approves', async () => {
    // checker is the Administrator here, admin the Super Admin who approves.
    const officer = await createUser({ roles: ['LOAN_OFFICER'] });
    const signedIn = await api.signInFirstTime(officer.username, PASSWORD, 'Hn7!vTq2Lp@9');
    const read = async () => (await admin.get<User>(`/api/v1/users/${officer.id}`)).body.data;
    const before = await read();
    // The console sends the whole form.
    const form = { version: before.version, fullName: 'Managed User', email: before.email, phoneNumber: before.username, branchCode: 'HQ', status: 'ACTIVE' };

    const asked = await checker.patch<Ticket>(`/api/v1/users/${officer.id}`, { ...form, roles: ['LOAN_OFFICER', 'BRANCH_MANAGER'] });
    expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
    expect((await read()).roles).toEqual(['LOAN_OFFICER']);
    const approved = await admin.post<Approval>(`/api/v1/approvals/${asked.body.data.approvalId}/approve`, {});
    expect(approved.body.data.status, JSON.stringify(approved.body)).toBe('APPROVED');
    expect([...(await read()).roles].sort()).toEqual(['BRANCH_MANAGER', 'LOAN_OFFICER']);
    expect((await signedIn.get('/api/v1/users/me')).status).toBe(401);

    // Not with their sign-in details, not to Super Admin: refused at once, with nothing waiting for a checker.
    const now = { ...form, version: (await read()).version };
    for (const change of [
      { roles: ['USER'], email: `${unique('taken.')}@example.com` },
      { roles: ['LOAN_OFFICER', 'SUPER_ADMIN'] },
    ]) {
      const refused = await checker.patch(`/api/v1/users/${officer.id}`, { ...now, ...change });
      expect(refused.status, JSON.stringify(change)).toBe(403);
    }
    const list = await admin.get<User[]>('/api/v1/users?search=admin&pageSize=50');
    const root = list.body.data.find((u) => u.email === 'admin@nib.et')!;
    expect((await checker.patch(`/api/v1/users/${root.id}`, { version: root.version, roles: ['USER'] })).status).toBe(403);
  });

  it('does not let the person who gets the roles approve them', async () => {
    const other = await createUser({ roles: ['ADMIN'] });
    const second = await api.signInFirstTime(other.username, PASSWORD, 'Hn7!vTq2Lp@9');
    const ask = async () => {
      const { version } = (await admin.get<User>(`/api/v1/users/${other.id}`)).body.data;
      const asked = await checker.patch<Ticket>(`/api/v1/users/${other.id}`, { version, roles: ['ADMIN', 'FINANCE'] });
      expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
      return asked.body.data.approvalId;
    };
    const own = await second.post<Approval>(`/api/v1/approvals/${await ask()}/approve`, {});
    expect(own.body.data.status, JSON.stringify(own.body)).toBe('FAILED');
    expect((await admin.get<User>(`/api/v1/users/${other.id}`)).body.data.roles).toEqual(['ADMIN']);

    const approved = await admin.post<Approval>(`/api/v1/approvals/${await ask()}/approve`, {});
    expect(approved.body.data.status, JSON.stringify(approved.body)).toBe('APPROVED');
  });

  it('has an administrator make the account first, and give it lending roles after', async () => {
    const body = { email: `${unique('new.')}@example.com`, fullName: 'New Person', phoneNumber: uniquePhone(), password: PASSWORD };
    const refused = await checker.post('/api/v1/users', { ...body, roles: ['BRANCH_MANAGER'] }, idempotent());
    expect(refused.status).toBe(403);
    expect(refused.body.error?.message).toContain('Give it the role User, then change its roles');
    const created = await checker.post<User>('/api/v1/users', { ...body, roles: ['USER'] }, idempotent());
    expect(created.status, JSON.stringify(created.body.error)).toBe(201);
    const asked = await checker.patch<Ticket>(`/api/v1/users/${created.body.data.id}`, {
      version: created.body.data.version,
      roles: ['BRANCH_MANAGER'],
    });
    expect(asked.status, JSON.stringify(asked.body.error)).toBe(202);
  });

  it('shows lending scopes only of the people the caller may read, and changes only those', async () => {
    const scopes = '/api/v1/lending/staff-scopes';
    const other = await createUser({ roles: ['USER'], branchCode: 'HAW01' });
    const officer = await createUser({ roles: ['LOAN_OFFICER'], branchCode: 'HAW01' });
    const limited = await admin.put(`${scopes}/${officer.id}/units`, { units: [{ kind: 'BRANCH', code: 'HAW01' }] });
    expect(limited.status, JSON.stringify(limited.body.error)).toBe(200);

    // jdoe reads their own record, manager those of branch ADD01.
    const jdoe = await api.as('jdoe');
    const manager = await api.as('manager');
    const me = (await jdoe.get<User>('/api/v1/users/me')).body.data;
    for (const caller of [jdoe, manager]) {
      expect((await caller.get(`${scopes}/${me.id}`)).status).toBe(200);
      expect((await caller.get(`${scopes}/${officer.id}`)).status).toBe(403);
      const list = await caller.get<unknown[]>(`${scopes}?userIds=${officer.id}`);
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
    }
    const seen = await admin.get<Array<{ userId: string }>>(`${scopes}?userIds=${officer.id}`);
    expect(seen.body.data.map((s) => s.userId)).toEqual([officer.id]);

    const outside = await manager.put(`${scopes}/${other.id}/units`, { units: [{ kind: 'BRANCH', code: 'ADD01' }] });
    expect(outside.status).toBe(403);
  });

  it('ends the sessions of someone whose role or role permissions change', async () => {
    const clerk = await createUser({ roles: ['AUDITOR'] });
    // The first sign-in asks for a new password; an administrator's temporary one is replaced here.
    const signedIn = await api.signInFirstTime(clerk.username, PASSWORD, 'Hn7!vTq2Lp@9');
    expect((await signedIn.get('/api/v1/users/me')).status).toBe(200);

    const current = (await admin.get<User>(`/api/v1/users/${clerk.id}`)).body.data;
    const requested = await admin.patch<Ticket>(`/api/v1/users/${clerk.id}`, {
      version: current.version,
      roles: ['USER'],
    });
    expect((await signedIn.get('/api/v1/users/me')).status).toBe(200);
    await checker.post(`/api/v1/approvals/${requested.body.data.approvalId}/approve`, {});
    // The very next request with the old token is refused.
    expect((await signedIn.get('/api/v1/users/me')).status).toBe(401);
  });

  it('deletes a user through four-eyes approval, then restores it', async () => {
    const user = await createUser();
    const requested = await admin.delete<Ticket>(
      `/api/v1/users/${user.id}?version=${user.version}`,
      undefined,
      {
        'x-change-reason': 'Left the bank',
      },
    );
    expect(requested.status).toBe(202);
    const { approvalId } = requested.body.data;

    // The maker cannot decide their own request.
    expect((await admin.post(`/api/v1/approvals/${approvalId}/approve`, {})).status).toBe(403);
    const pending = await admin.get<Record<string, string>>(
      `/api/v1/approvals/pending?resourceType=User&ids=${user.id}`,
    );
    expect(pending.body.data[user.id]).toBe(approvalId);

    const approved = await checker.post<Approval>(`/api/v1/approvals/${approvalId}/approve`, {
      comment: 'Confirmed with HR',
    });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('APPROVED');
    // Deleted users are no longer served, nor listed unless the deleted ones are asked for:
    // that list is where the console finds them to restore them.
    expect((await admin.get(`/api/v1/users/${user.id}`)).status).toBe(404);
    const ids = async (query: string) =>
      (await admin.get<User[]>(`/api/v1/users?search=${user.username}${query}`)).body.data.map(
        (u) => u.id,
      );
    expect(await ids('')).not.toContain(user.id);
    expect(await ids('&filter[deleted]=true')).toEqual([user.id]);

    const restored = await admin.post<User>(`/api/v1/users/${user.id}/restore`);
    expect(restored.status).toBeLessThan(300);
    expect((await checker.post(`/api/v1/approvals/${approvalId}/approve`, {})).status).toBe(409);
  });
});

describe('roles and approvals', () => {
  const create = async () => {
    const code = unique('ROLE_')
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_');
    const requested = await admin.post<Ticket>(
      '/api/v1/roles',
      {
        code,
        name: `Role ${code}`,
        description: 'Created by the API tests',
        permissions: ['users:read'],
      },
      { 'x-change-reason': 'New team' },
    );
    expect(requested.status).toBe(202);
    const approved = await checker.post<Approval>(
      `/api/v1/approvals/${requested.body.data.approvalId}/approve`,
      {},
    );
    expect(approved.body.data.status).toBe('APPROVED');
    const found = await admin.get<Role[]>(`/api/v1/roles?search=${code}`);
    return found.body.data.find((r) => r.code === code)!;
  };

  it('lists roles, reads one and the permission catalogue', async () => {
    const roles = await admin.get<Role[]>('/api/v1/roles?sort=name:asc&filter[isSystem]=true');
    expect(roles.status).toBe(200);
    expect(roles.body.data.length).toBeGreaterThan(0);
    const one = await admin.get<Role>(`/api/v1/roles/${roles.body.data[0]!.id}`);
    expect(one.status).toBe(200);
    expect((await admin.get(`/api/v1/roles/${crypto.randomUUID()}`)).status).toBe(404);
    const catalogue = await admin.get<Array<{ code: string }>>('/api/v1/permissions');
    expect(catalogue.body.data.map((p) => p.code)).toContain('users:read');
  });

  it('creates a role after approval, rejects an update, and lets the maker withdraw a delete', async () => {
    const role = await create();
    expect(role.permissions).toEqual(['users:read']);

    const update = await admin.patch<Ticket>(`/api/v1/roles/${role.id}`, {
      version: role.version,
      name: 'Renamed role',
      permissions: ['users:read', 'audit:read'],
    });
    expect(update.status).toBe(202);
    const tooShort = await checker.post(`/api/v1/approvals/${update.body.data.approvalId}/reject`, {
      comment: 'x',
    });
    expect(tooShort.status).toBe(400);
    const rejected = await checker.post<Approval>(
      `/api/v1/approvals/${update.body.data.approvalId}/reject`,
      { comment: 'Too broad' },
    );
    expect(rejected.body.data.status).toBe('REJECTED');

    const removal = await admin.delete<Ticket>(`/api/v1/roles/${role.id}?version=${role.version}`);
    expect(removal.status).toBe(202);
    const second = await admin.delete(`/api/v1/roles/${role.id}?version=${role.version}`);
    expect(second.status).toBe(409);
    // Only the maker may withdraw.
    expect(
      (await checker.post(`/api/v1/approvals/${removal.body.data.approvalId}/cancel`)).status,
    ).toBe(422);
    const cancelled = await admin.post<Approval>(
      `/api/v1/approvals/${removal.body.data.approvalId}/cancel`,
    );
    expect(cancelled.body.data.status).toBe('CANCELLED');
  });

  it('deletes a role after approval, and refuses deleting a role in use', async () => {
    const role = await create();
    const removal = await admin.delete<Ticket>(`/api/v1/roles/${role.id}?version=${role.version}`);
    const approved = await checker.post<Approval>(
      `/api/v1/approvals/${removal.body.data.approvalId}/approve`,
      {},
    );
    expect(approved.body.data.status).toBe('APPROVED');
    expect((await admin.get(`/api/v1/roles/${role.id}`)).status).toBe(404);

    const system = (await admin.get<Role[]>('/api/v1/roles?filter[isSystem]=true')).body.data[0]!;
    const refused = await admin.delete(`/api/v1/roles/${system.id}?version=${system.version}`);
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });

  it('shows each box of the approvals workspace, a request and the policy', async () => {
    for (const box of ['inbox', 'mine', 'history', 'all']) {
      const reply = await admin.get<Approval[]>(
        `/api/v1/approvals?box=${box}&status=PENDING,APPROVED,REJECTED&search=role&page=1&pageSize=10`,
      );
      expect(reply.status).toBe(200);
    }
    const mine = await admin.get<Approval[]>('/api/v1/approvals?box=mine');
    const request = await checker.get<Approval>(`/api/v1/approvals/${mine.body.data[0]!.id}`);
    expect(request.status).toBe(200);
    expect((await admin.get(`/api/v1/approvals/${crypto.randomUUID()}`)).status).toBe(404);

    const summary = await checker.get<{ inbox: number; mine: number }>('/api/v1/approvals/summary');
    expect(summary.body.data).toEqual({ inbox: expect.any(Number), mine: expect.any(Number) });
    const policy = await admin.get<Array<{ action: string; required: boolean }>>(
      '/api/v1/approvals/policy',
    );
    expect(policy.body.data.find((p) => p.action === 'roles.create')?.required).toBe(true);
    expect((await admin.get('/api/v1/approvals?box=nope')).status).toBe(400);
  });
});
