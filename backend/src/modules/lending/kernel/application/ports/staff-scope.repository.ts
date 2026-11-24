/**
 * Provider scope of staff: a person with a scope works for one provider only
 * (sees its applications, loans, borrowers and approval queue); a person
 * without one is platform staff.
 */
export interface StaffScopeRepository {
  providerOf(userId: string): Promise<string | null>;
  /** Sets (or with null clears) a person's provider. */
  assign(userId: string, providerId: string | null, actorId: string): Promise<void>;
  /** userId → providerId of every scoped person among `userIds`. */
  providersOf(userIds: readonly string[]): Promise<Map<string, string>>;
  /** Users confined to a provider. */
  usersOf(providerId: string): Promise<string[]>;
}

export const STAFF_SCOPES = Symbol('StaffScopeRepository');
