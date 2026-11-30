import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import type { FieldIssue } from '#core/domain/errors/app-error.js';
import { DOCUMENT_KIND_KEYS, type DocumentKind } from '#modules/lending/domain/document-kinds.js';
import { checkInt, isDecimalText, Issues } from '#modules/lending/domain/validation.js';

export type DocumentScope = 'GLOBAL' | 'PRODUCT';

/** What a document type may change after it is created. */
export interface DocumentTypeChanges {
  name: string;
  description: string;
  requiresExpiry: boolean;
  /**
   * Asked only by products that lend more than this (decimal text, in the
   * loans' currency); null: asked by every product (the bank's) or every
   * product listing it (a provider's). A small starter product can then ask
   * for less than a large one.
   */
  askAboveAmount: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  sortOrder: number;
}

/**
 * A kind of document borrowers provide. Its owner (the bank, or one provider)
 * and what the borrower provides are fixed once created: changing either would
 * change who approved the documents on file, or what they were approved as.
 */
export interface DocumentTypeDetails extends DocumentTypeChanges {
  scope: DocumentScope;
  providerId: string | null;
  kind: DocumentKind;
}

export function documentTypeChangeIssues(c: DocumentTypeChanges): FieldIssue[] {
  const issues = new Issues();
  const name = c.name.trim();
  if (name.length < 2) issues.add('name', 'Name the document.');
  else if (name.length > 100) issues.add('name', 'Use at most 100 characters.');
  if (c.description.trim().length > 300) issues.add('description', 'Use at most 300 characters.');
  if (c.status !== 'ACTIVE' && c.status !== 'INACTIVE') issues.add('status', 'Choose active or inactive.');
  checkInt(issues, 'sortOrder', c.sortOrder, 0, 999);
  const above = c.askAboveAmount?.trim() || null;
  if (above !== null && !(isDecimalText(above, 2) && Number(above) > 0 && Number(above) <= 1_000_000_000)) {
    issues.add('askAboveAmount', 'Enter a positive amount with at most two decimals, or leave it empty.');
  }
  return issues.list;
}

export function documentTypeIssues(d: DocumentTypeDetails): FieldIssue[] {
  const issues = new Issues();
  issues.list.push(...documentTypeChangeIssues(d));
  if (d.scope !== 'GLOBAL' && d.scope !== 'PRODUCT') issues.add('scope', 'Choose bank or provider.');
  if (d.scope === 'PRODUCT' && !d.providerId) {
    issues.add('providerId', 'Choose the provider this document belongs to.');
  }
  if (!DOCUMENT_KIND_KEYS.includes(d.kind)) issues.add('kind', 'Choose what the borrower provides.');
  return issues.list;
}

export class DocumentType extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private props: DocumentTypeDetails,
  ) {
    super(meta);
  }

  static create(details: DocumentTypeDetails, actorId: string | null, id?: string): DocumentType {
    const normalized: DocumentTypeDetails = {
      ...details,
      name: details.name.trim(),
      description: details.description.trim(),
      askAboveAmount: details.askAboveAmount?.trim() || null,
      providerId: details.scope === 'GLOBAL' ? null : details.providerId,
    };
    const issues = new Issues();
    issues.list.push(...documentTypeIssues(normalized));
    issues.throwIfAny();
    return new DocumentType(BaseEntity.newMetadata(actorId, id), normalized);
  }

  static reconstitute(meta: EntityMetadata, props: DocumentTypeDetails): DocumentType {
    return new DocumentType(meta, props);
  }

  /** Documents already on file keep their review; this changes what is asked for next. */
  update(changes: DocumentTypeChanges, actorId: string | null): void {
    const issues = new Issues();
    issues.list.push(...documentTypeChangeIssues(changes));
    issues.throwIfAny();
    this.props = {
      ...this.props,
      ...changes,
      name: changes.name.trim(),
      description: changes.description.trim(),
      askAboveAmount: changes.askAboveAmount?.trim() || null,
    };
    this.touch(actorId);
  }

  get name() {
    return this.props.name;
  }
  get scope() {
    return this.props.scope;
  }
  get providerId() {
    return this.props.providerId;
  }
  get kind() {
    return this.props.kind;
  }
  get status() {
    return this.props.status;
  }
  get requiresExpiry() {
    return this.props.requiresExpiry;
  }
  get description() {
    return this.props.description;
  }
  get sortOrder() {
    return this.props.sortOrder;
  }
  get askAboveAmount() {
    return this.props.askAboveAmount;
  }

  details(): DocumentTypeDetails {
    return { ...this.props };
  }

  changes(): DocumentTypeChanges {
    const { name, description, requiresExpiry, askAboveAmount, status, sortOrder } = this.props;
    return { name, description, requiresExpiry, askAboveAmount, status, sortOrder };
  }
}
