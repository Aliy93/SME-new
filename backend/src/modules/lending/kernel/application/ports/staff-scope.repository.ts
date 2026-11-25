import type { StaffUnit } from '#modules/lending/domain/branches.js';

/**
 * Scope of staff. A person with a provider works for that provider only (sees
 * its applications, loans, borrowers and approval queue); a person without one
 * is platform staff. A person with units sees the borrowers of those branches
 * and districts only; without units, of every branch.
 */
export interface StaffScopeRepository {
  providerOf(userId: string): Promise<string | null>;
  /** Sets (or with null clears) a person's provider. */
  assign(userId: string, providerId: string | null, actorId: string): Promise<void>;
  /** userId → providerId of every scoped person among `userIds`. */
  providersOf(userIds: readonly string[]): Promise<Map<string, string>>;
  /** Users confined to a provider. */
  usersOf(providerId: string): Promise<string[]>;
  unitsOf(userId: string): Promise<StaffUnit[]>;
  /** userId → units of every person among `userIds` confined to some. */
  unitsOfUsers(userIds: readonly string[]): Promise<Map<string, StaffUnit[]>>;
  /** Replaces a person's units (none: every branch). */
  assignUnits(userId: string, units: readonly StaffUnit[], actorId: string): Promise<void>;
}

export const STAFF_SCOPES = Symbol('StaffScopeRepository');
