import { z } from 'zod';
import { SIGN_IN_PHONE_MESSAGE, signInPhone } from '../domain/sign-in.js';

/**
 * Request contracts for the users API (validated before any processing and
 * reused to generate the OpenAPI documentation).
 */
/**
 * Transport bounds only. The configurable account security policy (length,
 * composition, history, personal info, common passwords) is enforced by
 * PasswordPolicyService so every entry point applies the same rules.
 */
export const PASSWORD_POLICY = z.string().min(1).max(256);

/**
 * Staff sign in with their mobile number: 0911223344, 911223344, +251911223344
 * or 251911223344 (Ethio Telecom 09…, Safaricom 07…). It is stored as 0911223344.
 */
const mobile = z
  .string()
  .trim()
  .max(32)
  .refine((v) => signInPhone(v) !== null, SIGN_IN_PHONE_MESSAGE);
const branch = z.string().trim().min(1).max(16);
const roles = z.array(z.string().trim().min(1).max(64)).min(1).max(20);

export const CreateUserSchema = z.strictObject({
  /** The mobile number: the account signs in with it. */
  phoneNumber: mobile,
  email: z.email().max(254),
  fullName: z.string().trim().min(2).max(160),
  password: PASSWORD_POLICY,
  branchCode: branch.nullish(),
  roles,
});
export type CreateUserBody = z.infer<typeof CreateUserSchema>;

export const UpdateUserSchema = z
  .strictObject({
    version: z.int().min(1),
    fullName: z.string().trim().min(2).max(160).optional(),
    email: z.email().max(254).optional(),
    /** A new number is a new sign-in name (the account's sessions end). It cannot be removed. */
    phoneNumber: mobile.optional(),
    branchCode: branch.nullish(),
    status: z.enum(['ACTIVE', 'LOCKED', 'DISABLED']).optional(),
    roles: roles.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Nothing to update' });
export type UpdateUserBody = z.infer<typeof UpdateUserSchema>;

/**
 * Self-service: the display name only. The mobile number is the sign-in name
 * and e-mail changes need verification: administrators change them.
 */
export const UpdateMyProfileSchema = z
  .strictObject({
    version: z.int().min(1),
    fullName: z.string().trim().min(2).max(160).optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'Nothing to update' });
export type UpdateMyProfileBody = z.infer<typeof UpdateMyProfileSchema>;

export const UserIdParamSchema = z.uuid();

export const VersionQuerySchema = z.object({ version: z.coerce.number().int().min(1).optional() });

export const ResetPasswordSchema = z.strictObject({ newPassword: PASSWORD_POLICY });
