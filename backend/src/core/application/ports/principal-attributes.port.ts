/**
 * ABAC attributes contributed by feature modules.
 *
 * A user's own attributes (branch, …) come from the users module. A feature
 * that confines people in its own terms registers a contributor, and its
 * attributes travel in the access token next to the user's:
 *
 *   onModuleInit() {
 *     this.attributes.register({
 *       keys: ['providerId'],
 *       scoping: ['providerId'],          // also confines approval queues
 *       resolve: (userId) => this.scopes.attributesOf(userId),
 *     });
 *   }
 *
 * They are resolved when a session is issued or refreshed, and when the
 * approvals module rebuilds a maker's authority. Values are strings or null.
 */
export interface PrincipalAttributeContributor {
  /** Attribute names this contributor answers for (never `branchCode`). */
  readonly keys: readonly string[];
  /**
   * Attributes that confine a person to one slice of the data. A person with a
   * value for a scoping attribute only sees maker–checker requests made for
   * that same value (see ApprovalHandler.scope).
   */
  readonly scoping?: readonly string[];
  resolve(userId: string): Promise<Record<string, string | null>>;
}

export interface PrincipalAttributes {
  register(contributor: PrincipalAttributeContributor): void;
  /** Every contributed attribute of a user (keys without a value are null). */
  resolve(userId: string): Promise<Record<string, string | null>>;
  /** Names of the scoping attributes (see PrincipalAttributeContributor.scoping). */
  scopingKeys(): string[];
}

export const PRINCIPAL_ATTRIBUTES = Symbol('PrincipalAttributes');
