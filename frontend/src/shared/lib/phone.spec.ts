import { describe, expect, it } from 'vitest';
import { signInLabel, signInPhone, signsInWithPhone, spacedPhone } from './phone';

describe('staff sign-in phone numbers', () => {
  it.each([
    ['0911223344', '0911223344'],
    ['911223344', '0911223344'],
    ['+251911223344', '0911223344'],
    ['251911223344', '0911223344'],
    [' +251 911 22 33 44 ', '0911223344'],
    ['0711223344', '0711223344'],
  ])('reads %s as %s', (typed, stored) => {
    expect(signInPhone(typed)).toBe(stored);
  });

  it.each(['0111223344', '091122334', '0911abc344', '+12025550123', 'admin', ''])(
    'does not read %s as a mobile number',
    (typed) => {
      expect(signInPhone(typed)).toBeNull();
    },
  );

  it('shows a number spaced and an old username with @', () => {
    expect(spacedPhone('0911223344')).toBe('0911 22 33 44');
    expect(signsInWithPhone('0911223344')).toBe(true);
    expect(signsInWithPhone('admin')).toBe(false);
    expect(signInLabel('0911223344')).toBe('0911 22 33 44');
    expect(signInLabel('admin')).toBe('@admin');
    expect(signInLabel(null)).toBe('—');
  });
});
