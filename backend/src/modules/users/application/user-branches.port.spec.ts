import { ValidationError } from '#core/domain/errors/app-error.js';
import { assertOpenBranch, type UserBranches } from './user-branches.port.js';

const open = (...codes: string[]): UserBranches => ({
  isOpen: (code) => Promise.resolve(codes.includes(code)),
});

describe('the branch an account is placed in', () => {
  it('is an open branch on the list', async () => {
    await expect(assertOpenBranch(open('HQ', 'ADD01'), 'ADD01')).resolves.toBeUndefined();
    await expect(assertOpenBranch(open('HQ'), 'NOWHERE')).rejects.toThrow(ValidationError);
  });

  it('may be none at all', async () => {
    await expect(assertOpenBranch(open(), null)).resolves.toBeUndefined();
    await expect(assertOpenBranch(open(), undefined)).resolves.toBeUndefined();
  });

  it('names the field and the code', async () => {
    const error = await assertOpenBranch(open(), 'GON01').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect(JSON.stringify(error)).toContain('branchCode');
    expect((error as Error).message + JSON.stringify(error)).toContain('GON01');
  });
});
