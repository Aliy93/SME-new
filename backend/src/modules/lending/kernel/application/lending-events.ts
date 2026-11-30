/**
 * Facts the lending features publish on AppCore's event bus, after their
 * transaction commits, so one feature can react to another without importing
 * it (documents → applications waiting for them).
 */
export const LendingEvents = {
  /** A reviewer approved a borrower's document. */
  DocumentApproved: 'lending.document-approved',
} as const;

export interface DocumentApprovedEvent {
  borrowerId: string;
  documentId: string;
}
