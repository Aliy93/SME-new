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
   * Attributes that confine a person to a slice of the data. Several values
   * are separated by commas. A person with a value for a scoping attribute
   * only sees maker–checker requests made for one of their values (see
   * ApprovalHandler.scope); with two such attributes, for both.
   */
  readonly scoping?: readonly string[];
  /**
   * Permissions that reach beyond any slice ("audit:read"): never granted to a
   * person confined by one of these attributes, whatever their roles say.
   */
  readonly withholds?: readonly string[];
  resolve(userId: string): Promise<Record<string, string | null>>;
}

export interface PrincipalAttributes {
  register(contributor: PrincipalAttributeContributor): void;
  /** Every contributed attribute of a user (keys without a value are null). */
  resolve(userId: string): Promise<Record<string, string | null>>;
  /** Names of the scoping attributes (see PrincipalAttributeContributor.scoping). */
  scopingKeys(): string[];
  /** Is this permission withheld from a person with these attributes? */
  withheld(attributes: Record<string, string | null>, permission: string): boolean;
}

export const PRINCIPAL_ATTRIBUTES = Symbol('PrincipalAttributes');
