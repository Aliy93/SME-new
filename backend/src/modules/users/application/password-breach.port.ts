/**
 * Known-breached password lookup, asked only for a password that passes every
 * local rule. An unavailable lookup never blocks the change (fails open).
 */
export interface PasswordBreachCheck {
  isBreached(password: string): Promise<boolean>;
}

export const PASSWORD_BREACH_CHECK = Symbol('PasswordBreachCheck');
