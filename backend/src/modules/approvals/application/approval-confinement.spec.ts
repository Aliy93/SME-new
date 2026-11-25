import { vi } from 'vitest';
import type { PrincipalAttributes } from '#core/application/ports/principal-attributes.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ApprovalGateService } from './approval-gate.service.js';

const OF_USER: Record<string, Record<string, string | null>> = {
  anywhere: {},
  bole: { unit: 'B:ADD01' },
  addis: { unit: 'D:AA,D:SH' },
  lender: { providerId: 'p1', unit: 'B:ADD01' },
  otherLender: { providerId: 'p2' },
};

const attributes: PrincipalAttributes = {
  register: () => undefined,
  resolve: (id) => Promise.resolve(OF_USER[id] ?? {}),
  scopingKeys: () => ['providerId', 'unit'],
  withheld: () => false,
};

function setup() {
  const repo = { create: vi.fn(() => Promise.resolve()), findPendingFor: () => Promise.resolve(null) };
  const events = { publish: vi.fn((_event: { payload: { checkerIds: string[] } }) => Promise.resolve()) };
  const gate = new ApprovalGateService(
    repo as never,
    {
      findContacts: () => Promise.resolve([{ fullName: 'Maker' }]),
      findActiveUserIds: () => Promise.resolve(Object.keys(OF_USER)),
    } as never,
    events as never,
    { current: () => undefined } as never,
    { enabled: true, actions: [], expiryHours: 24 },
    attributes,
  );
  return { gate, repo, events };
}

const who = (id: string) => ({ userId: id, attributes: OF_USER[id]!, permissions: [] }) as unknown as Principal;

describe('a maker–checker request and the slices it belongs to', () => {
  const loan = ['providerId:p1', 'unit:B:ADD01', 'unit:D:AA'];

  it('is seen by people of one of its slices, for every way they are confined', () => {
    const { gate } = setup();
    const seeing = (scopes: string[]) => Object.keys(OF_USER).filter((id) => gate.inScope(who(id), scopes));
    expect(seeing(loan)).toEqual(['anywhere', 'bole', 'addis', 'lender']);
    expect(seeing(['providerId:p1', 'unit:B:BHD01', 'unit:D:AM'])).toEqual(['anywhere']);
    expect(seeing(['providerId:p2', 'unit:B:ADD01', 'unit:D:AA'])).toEqual(['anywhere', 'bole', 'addis', 'otherLender']);
  });

  it('without a slice is for people who are not confined', () => {
    const { gate } = setup();
    expect(Object.keys(OF_USER).filter((id) => gate.inScope(who(id), []))).toEqual(['anywhere']);
    // A provider's request about no branch: not for staff of some branches.
    expect(gate.inScope(who('lender'), ['providerId:p1'])).toBe(false);
  });

  it('lists only what a person’s slices allow: one of each kind', () => {
    const { gate } = setup();
    expect(gate.confinementOf(who('anywhere'))).toEqual([]);
    expect(gate.confinementOf(who('addis'))).toEqual([['unit:D:AA', 'unit:D:SH']]);
    expect(gate.confinementOf(who('lender'))).toEqual([['providerId:p1'], ['unit:B:ADD01']]);
  });

  it('keeps its slices, and tells only the checkers who may see it', async () => {
    const { gate, repo, events } = setup();
    gate.register({
      action: 'test.write-off',
      resourceType: 'Loan',
      checkerPermissions: [],
      mandatory: true,
      scope: () => Promise.resolve({ providerId: 'p2', unit: ['B:ADD01', 'D:AA'] }),
      describe: () => Promise.resolve({ resourceId: 'l1', summary: 'Write off', before: null, after: null }),
      execute: () => Promise.resolve(null),
    });
    await gate.submit({
      action: 'test.write-off',
      principal: who('anywhere'),
      payload: {},
      comment: null,
      execute: () => Promise.reject(new Error('gated')),
    });
    const [[saved]] = repo.create.mock.calls as unknown as [[{ scopes: string[] }]];
    expect(saved.scopes).toEqual(['providerId:p2', 'unit:B:ADD01', 'unit:D:AA']);
    expect(events.publish.mock.calls[0]![0].payload.checkerIds).toEqual(['anywhere', 'bole', 'addis', 'otherLender']);
  });
});
