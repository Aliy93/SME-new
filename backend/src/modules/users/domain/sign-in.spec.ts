import { ValidationError } from '#core/domain/errors/app-error.js';
import { signInName, signInPhone, signsInWithPhone } from './sign-in.js';
import { User } from './user.entity.js';

describe('staff sign in with their mobile number', () => {
  it.each([
    ['0911223344', '0911223344'],
    ['911223344', '0911223344'],
    ['+251911223344', '0911223344'],
    ['251911223344', '0911223344'],
    [' +251 911 22 33 44 ', '0911223344'],
    ['0911-22-33-44', '0911223344'],
    ['(0911) 223344', '0911223344'],
    ['0711223344', '0711223344'],
  ])('reads %s as %s', (typed, stored) => {
    expect(signInPhone(typed)).toBe(stored);
  });

  it.each([
    ['a landline', '0111223344'],
    ['too few digits', '091122334'],
    ['too many digits', '09112233445'],
    ['letters in it', '0911abc344'],
    ['another country', '+12025550123'],
    ['a username', 'admin'],
    ['nothing', ''],
  ])('is not %s', (_label, typed) => {
    expect(signInPhone(typed)).toBeNull();
  });

  it('finds an account by its number however it is written, else by the name as typed', () => {
    expect(signInName('+251 911 22 33 44')).toBe('0911223344');
    // An account from before phone sign-in keeps its username until it is given a number.
    expect(signInName(' Admin ')).toBe('admin');
  });

  it('tells a phone sign-in from an old username', () => {
    expect(signsInWithPhone('0911223344')).toBe(true);
    expect(signsInWithPhone('admin')).toBe(false);
    expect(signsInWithPhone('251911223344')).toBe(false);
  });
});

describe("an account's sign-in number", () => {
  const user = () =>
    User.create(
      {
        username: 'officer',
        email: 'officer@nib.et',
        fullName: 'Hanna Girma',
        passwordHash: 'h',
        roleCodes: ['LOAN_OFFICER'],
      },
      'creator',
    );

  it('becomes the username too, in its stored form', () => {
    const account = user();
    account.changeSignInPhone('+251 911 22 33 44', 'admin-id');
    expect(account.username).toBe('0911223344');
    expect(account.phoneNumber).toBe('0911223344');
  });

  it('must be a mobile number', () => {
    const account = user();
    expect(() => account.changeSignInPhone('0111223344', 'admin-id')).toThrow(ValidationError);
    expect(account.username).toBe('officer');
  });
});
