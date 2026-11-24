/** Constant-time comparison of secrets and signatures (no length or prefix leak). */
export interface SecretComparer {
  matches(a: string | null | undefined, b: string | null | undefined): boolean;
}

export const SECRET_COMPARER = Symbol('SecretComparer');
