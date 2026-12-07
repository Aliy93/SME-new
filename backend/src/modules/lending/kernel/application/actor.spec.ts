import type { Principal } from '#core/application/security/principal.js';
import { applyingActor, makerName } from './actor.js';

const maker = { userId: 'u-17', username: '0911000017' } as Principal;
const approved = {
  approvalId: 'ap-1',
  checker: { id: 'u-18', name: 'Abel Tadesse' },
  maker: { id: 'u-17', name: 'Liya Mesfin' },
};

describe('who records name on an approved change', () => {
  it('names the maker as the approval request recorded them, like the checker', () => {
    expect(makerName(maker, approved)).toBe('Liya Mesfin');
    expect(applyingActor(maker, approved)).toEqual({ id: 'u-18', name: 'Abel Tadesse', type: 'ADMIN' });
  });

  it('falls back to the sign-in name when the change applies directly', () => {
    expect(makerName(maker)).toBe('0911000017');
    expect(makerName(maker, { approvalId: 'ap-2', checker: approved.checker })).toBe('0911000017');
  });
});
