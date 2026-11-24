import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import { Issues } from '#modules/lending/domain/validation.js';

export interface EligibilityListProps {
  providerId: string;
  name: string;
  description: string | null;
  /** File the current contents came from, for "which spreadsheet is this?". */
  fileName: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  /** Read model. */
  entryCount: number;
  productCount: number;
}

function check(name: string, description: string | null): void {
  const issues = new Issues();
  const n = name.trim();
  if (n.length < 2) issues.add('name', 'Name the list.');
  else if (n.length > 100) issues.add('name', 'Use at most 100 characters.');
  if ((description ?? '').length > 300) issues.add('description', 'Use at most 300 characters.');
  issues.throwIfAny();
}

/**
 * A saved list of eligible customers, uploaded from a spreadsheet and attached
 * to as many of the provider's products as need it. Products point at the
 * list rather than copying it, so adding a customer opens every product using
 * it at once. Uploads are audit-logged, like scoring data, not queued for approval.
 */
export class EligibilityList extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private props: EligibilityListProps,
  ) {
    super(meta);
  }

  static create(
    input: { providerId: string; name: string; description: string | null; fileName: string | null },
    actor: { id: string; name: string },
  ): EligibilityList {
    check(input.name, input.description);
    return new EligibilityList(BaseEntity.newMetadata(actor.id), {
      providerId: input.providerId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      fileName: input.fileName,
      createdByName: actor.name,
      updatedByName: actor.name,
      entryCount: 0,
      productCount: 0,
    });
  }

  static reconstitute(meta: EntityMetadata, props: EligibilityListProps): EligibilityList {
    return new EligibilityList(meta, props);
  }

  /** Renames or re-describes the list, or records the file its contents came from. */
  revise(
    changes: { name?: string; description?: string | null; fileName?: string | null },
    actor: { id: string; name: string },
  ): void {
    const name = changes.name ?? this.props.name;
    const description = changes.description !== undefined ? changes.description : this.props.description;
    check(name, description);
    this.props = {
      ...this.props,
      name: name.trim(),
      description: description?.trim() || null,
      fileName: changes.fileName !== undefined ? changes.fileName : this.props.fileName,
      updatedByName: actor.name,
    };
    this.touch(actor.id);
  }

  get providerId() {
    return this.props.providerId;
  }
  get name() {
    return this.props.name;
  }
  get description() {
    return this.props.description;
  }
  get fileName() {
    return this.props.fileName;
  }
  get createdByName() {
    return this.props.createdByName;
  }
  get updatedByName() {
    return this.props.updatedByName;
  }
  get entryCount() {
    return this.props.entryCount;
  }
  get productCount() {
    return this.props.productCount;
  }

  snapshot(): Readonly<EligibilityListProps> {
    return { ...this.props };
  }
}
