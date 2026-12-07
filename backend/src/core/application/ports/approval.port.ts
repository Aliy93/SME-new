import type { Principal } from '../security/principal.js';

/**
 * Maker–checker (four-eyes) contract. Any feature can put an operation behind
 * approval WITHOUT depending on the approvals module:
 *
 *   1. Register a handler for the action (what to show the checker, how to apply it).
 *   2. Route the operation through the gate in the controller:
 *
 *        const outcome = await this.approvals.submit({
 *          action: 'roles.update', principal, payload: { id, ...body },
 *          execute: () => this.updateRole.execute({ principal, id, ...body }),
 *        });
 *        return this.gated(outcome, toDto, 'Role updated.');
 *
 * Whether an action needs approval is configuration (APPROVAL_ACTIONS), so the
 * same code runs with or without four-eyes control. When approval is needed the
 * request is validated up front (`describe`) and stored; a checker's approval
 * replays `execute` with the maker's (current) authority.
 */

export interface ApprovalDescription {
  resourceId: string | null;
  /** One-line, human-readable summary ("Update role Branch Teller"). */
  summary: string;
  /** Record before and after the change, for the checker's side-by-side diff. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

export interface ApprovalHandler<TPayload = Record<string, unknown>, TResult = unknown> {
  /** Stable action id: `<resource>.<operation>` (e.g. "roles.update"). */
  readonly action: string;
  /** Resource type shown to reviewers and used for pending-change lookups ("Role"). */
  readonly resourceType: string;
  /** Permissions the CHECKER must hold in addition to `approvals:approve`. */
  readonly checkerPermissions: readonly string[];
  /**
   * Validates the request NOW (fail fast for the maker) and describes it for the
   * checker. Throw an AppError to reject the submission.
   */
  describe(payload: TPayload, maker: Principal): Promise<ApprovalDescription>;
  /**
   * Applies the change on approval, with the maker's current authority.
   * `context` names the checker who approved it (for records that keep who
   * authorised a posting).
   */
  execute(payload: TPayload, maker: Principal, context?: ApprovalExecution): Promise<TResult>;

  /**
   * Always under four-eyes control, whatever APPROVAL_ACTIONS and
   * APPROVALS_ENABLED say (a function decides at submission time, e.g. from a
   * runtime setting). For changes that must never have a direct-write path.
   */
  readonly mandatory?: boolean | (() => Promise<boolean>);
  /**
   * The slice of data the request belongs to, as scoping attributes
   * (PrincipalAttributeContributor.scoping), e.g. `{ providerId: 'p1' }`. A
   * checker confined to another value never sees it; one confined to no value
   * sees every request. Several values: the request belongs to each of them.
   */
  scope?(payload: TPayload, maker: Principal): Promise<RequestScope | null>;
  /**
   * A labelled, formatted view of the change for the review screen, built
   * when the request is opened (so a pending request compares with the record
   * as it is now). Without it the screen shows the generic before/after diff.
   */
  present?(payload: TPayload, request: ApprovalPresentationInput): Promise<ApprovalPresentation>;
}

export type RequestScope = Readonly<Record<string, string | readonly string[] | null>>;

export interface ApprovalExecution {
  approvalId: string;
  checker: { id: string; name: string };
  /** Who asked for the change, by the name the request was recorded with. */
  maker?: { id: string; name: string };
}

export interface ApprovalPresentationInput {
  status: string;
  resourceId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** How one value is shown on the review screen. */
export type ApprovalDisplay =
  | { type: 'text'; text: string; mono?: boolean; muted?: boolean }
  /** A file the reviewer may open (an address under /api/ of this application). */
  | { type: 'file'; text: string; href: string }
  | { type: 'long'; text: string }
  | { type: 'color'; hex: string }
  | { type: 'icon'; icon: string; color: string }
  | { type: 'list'; items: string[] }
  | { type: 'table'; columns: string[]; rows: string[][] };

export interface ApprovalPresentationRow {
  label: string;
  /** Null when there is nothing to compare with (a creation, a one-off action). */
  before: ApprovalDisplay | null;
  after: ApprovalDisplay;
  changed: boolean;
}

export interface ApprovalPresentation {
  /** What approving does, in one sentence. */
  sentence: string;
  /** Consequences worth reading before deciding. */
  impact: string[];
  rows: ApprovalPresentationRow[];
  /** What "before" is: the record now (pending), or as it was when requested. */
  comparedWith: 'NOW' | 'AT_REQUEST' | null;
  /** The record changed after the request was made. */
  drifted: boolean;
  /** The record the request concerns, with a link to it. */
  subject: { label: string; name: string; href: string | null } | null;
  /** Free-text reason the maker gave inside the payload, if any. */
  reason: string | null;
}

export interface ApprovalTicket {
  approvalId: string;
  status: 'PENDING';
  action: string;
  resourceType: string;
  resourceId: string | null;
  summary: string;
  expiresAt: string;
}

export type GateOutcome<T> =
  { status: 'EXECUTED'; result: T } | { status: 'PENDING'; ticket: ApprovalTicket };

export interface GateRequest<T> {
  action: string;
  principal: Principal;
  /** Validated input needed to apply the change later. Never include secrets. */
  payload: Record<string, unknown>;
  /** Optional justification from the maker. */
  comment?: string | null;
  /** Runs the operation immediately when no approval is required. */
  execute: () => Promise<T>;
}

export interface ApprovalGate {
  submit<T>(request: GateRequest<T>): Promise<GateOutcome<T>>;
  isRequired(action: string): boolean;
  register(handler: ApprovalHandler): void;
}

export const APPROVAL_GATE = Symbol('ApprovalGate');
