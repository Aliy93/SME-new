import { describe, expect, it } from 'vitest';
import {
  createUserFormSchema,
  createUserSchema,
  importUserSchema,
  updateUserSchema,
} from './schemas';

const base = {
  phoneNumber: '0911223344',
  email: 'abebe@nib.et',
  fullName: 'Abebe Kebede',
  password: 'Harbor-Lights#77q',
  branchCode: '',
  roles: ['USER'],
};

describe('new user form: password confirmation', () => {
  it('accepts matching passwords', () => {
    expect(
      createUserFormSchema().safeParse({ ...base, confirmPassword: base.password }).success,
    ).toBe(true);
  });

  it('rejects a mismatch on the confirmation field', () => {
    const result = createUserFormSchema().safeParse({
      ...base,
      confirmPassword: 'Harbor-Lights#77',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['confirmPassword'],
      message: 'validation.passwordMismatch',
    });
  });

  it('requires the confirmation', () => {
    const result = createUserFormSchema().safeParse({ ...base, confirmPassword: '' });
    expect(result.error?.issues.map((i) => i.path.join('.'))).toContain('confirmPassword');
  });

  it('keeps the API schema unchanged (the confirmation is never sent)', () => {
    const parsed = createUserSchema().parse({ ...base, confirmPassword: base.password });
    expect(parsed).not.toHaveProperty('confirmPassword');
  });
});

describe('staff sign in with their mobile number', () => {
  it('is required, and sent as people dial it', () => {
    expect(createUserSchema().parse({ ...base, phoneNumber: '+251 911 22 33 44' })).toMatchObject({
      phoneNumber: '0911223344',
    });
    for (const phoneNumber of ['', '0111223344', 'abebe.k']) {
      const result = createUserSchema().safeParse({ ...base, phoneNumber });
      expect(result.error?.issues[0]).toMatchObject({
        path: ['phoneNumber'],
        message: 'validation.phone',
      });
    }
  });

  it('has no username to choose', () => {
    expect(createUserSchema().parse({ ...base, username: 'abebe.k' })).not.toHaveProperty(
      'username',
    );
  });

  it('cannot be emptied on an account that signs in with it; an older one may still lack it', () => {
    const edit = {
      version: 3,
      fullName: 'Abebe Kebede',
      email: 'abebe@nib.et',
      status: 'ACTIVE' as const,
      roles: ['USER'],
    };
    expect(
      updateUserSchema(undefined, { requirePhone: true }).safeParse({ ...edit, phoneNumber: '' })
        .success,
    ).toBe(false);
    expect(updateUserSchema().parse({ ...edit, phoneNumber: '' }).phoneNumber).toBeUndefined();
    expect(updateUserSchema().parse({ ...edit, phoneNumber: '911223344' }).phoneNumber).toBe(
      '0911223344',
    );
  });

  it('is the column an import needs', () => {
    const row = { fullName: 'Abebe Kebede', email: 'abebe@nib.et', roles: 'USER' };
    expect(importUserSchema().safeParse({ ...row, phoneNumber: '0911223344' }).success).toBe(true);
    expect(importUserSchema().safeParse(row).success).toBe(false);
  });
});
