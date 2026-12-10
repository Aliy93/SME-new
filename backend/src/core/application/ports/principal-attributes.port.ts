/** An account given a branch: a new one, or one moved there. */
export interface AccountPlacement {
  readonly userId: string;
  readonly branchCode: string;
  /** The branch it was in until now (null: a new account, or one without a branch). */
  readonly previousBranchCode: string | null;
  /** What its roles grant. */
  readonly permissions: readonly string[];
  /** Who gave it the branch. */
  readonly actor: { readonly userId: string; readonly username: string };
}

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
  /**
   * Permissions over the whole bank ("users:read") that a confined person keeps
   * only for their own slice: with a value for `key`, an unscoped grant of one
   * of them works only within `scope`, a ScopePolicy the feature registers
   * (without that policy it works nowhere).
   */
  readonly narrows?: {
    readonly key: string;
    readonly scope: string;
    readonly permissions: readonly string[];
  };
  resolve(userId: string): Promise<Record<string, string | null>>;
  /**
   * An account was given a branch. Runs inside the transaction that does it:
   * a feature that confines people by branch confines the account there and
   * then, so it never exists without its limits.
   */
  placed?(placement: AccountPlacement): Promise<void>;
}

export interface PrincipalAttributes {
  register(contributor: PrincipalAttributeContributor): void;
  /** Every contributed attribute of a user (keys without a value are null). */
  resolve(userId: string): Promise<Record<string, string | null>>;
  /** Names of the scoping attributes (see PrincipalAttributeContributor.scoping). */
  scopingKeys(): string[];
  /** Is this permission withheld from a person with these attributes? */
  withheld(attributes: Record<string, string | null>, permission: string): boolean;
  /** The scope an unscoped grant of this permission is narrowed to for such a person, if any. */
  narrowedScope?(attributes: Record<string, string | null>, permission: string): string | null;
  /** Tells every contributor that an account was given a branch (call it inside the transaction). */
  placed?(placement: AccountPlacement): Promise<void>;
}

export const PRINCIPAL_ATTRIBUTES = Symbol('PrincipalAttributes');
