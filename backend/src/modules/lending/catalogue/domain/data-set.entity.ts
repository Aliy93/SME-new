import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import {
  dataSetIssues,
  type DataColumn,
  type DataSetDefinition,
} from '#modules/lending/domain/data-provisioning.js';
import { Issues } from '#modules/lending/domain/validation.js';

export interface DataUploadSummary {
  id: string;
  fileName: string;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  uploadedBy: string | null;
  createdAt: Date;
}

export interface DataSetProps {
  providerId: string;
  name: string;
  columns: DataColumn[];
  /** Read model. */
  rowCount: number;
  recentUploads: DataUploadSummary[];
}

/**
 * Borrower data a provider uploads for scoring: a declared set of columns,
 * one identifying the borrower by phone number, filled from spreadsheets.
 */
export class DataSet extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private readonly props: DataSetProps,
  ) {
    super(meta);
  }

  static create(providerId: string, definition: DataSetDefinition, actorId: string | null): DataSet {
    const clean: DataSetDefinition = {
      name: definition.name.trim(),
      columns: definition.columns.map((c) => ({ ...c, name: c.name.trim() })),
    };
    const issues = new Issues();
    issues.list.push(...dataSetIssues(clean));
    issues.throwIfAny();
    return new DataSet(BaseEntity.newMetadata(actorId), {
      providerId,
      name: clean.name,
      columns: clean.columns,
      rowCount: 0,
      recentUploads: [],
    });
  }

  static reconstitute(meta: EntityMetadata, props: DataSetProps): DataSet {
    return new DataSet(meta, props);
  }

  get providerId() {
    return this.props.providerId;
  }
  get name() {
    return this.props.name;
  }
  get columns(): readonly DataColumn[] {
    return this.props.columns;
  }
  get rowCount() {
    return this.props.rowCount;
  }
  get recentUploads(): readonly DataUploadSummary[] {
    return this.props.recentUploads;
  }
}
