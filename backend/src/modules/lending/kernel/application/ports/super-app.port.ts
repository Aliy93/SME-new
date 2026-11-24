/** The super app the borrower app runs inside: who a bearer token belongs to. */
export interface SuperApp {
  readonly configured: boolean;
  /** Resolves `Bearer <token>` to the phone number it belongs to, or throws (400/401/502/503). */
  validateToken(authorization: string): Promise<{ phone: string }>;
}

export const SUPER_APP = Symbol('SuperApp');
