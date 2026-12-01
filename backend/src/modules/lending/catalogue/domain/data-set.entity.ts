import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import {
  cleanColumn,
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

/** The definition as it is kept (names and values trimmed), refused when anything is wrong with it. */
function checked(definition: DataSetDefinition): DataSetDefinition {
  const clean: DataSetDefinition = {
    name: definition.name.trim(),
    columns: definition.columns.map(cleanColumn),
  };
  const issues = new Issues();
  issues.list.push(...dataSetIssues(clean));
  issues.throwIfAny();
  return clean;
}

/**
 * Borrower data a provider uploads for scoring: a declared set of columns,
 * one identifying the borrower by phone number, filled from spreadsheets. A
 * text column may list the values it holds (as Gebeya's data types do).
 */
export class DataSet extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private readonly props: DataSetProps,
  ) {
    super(meta);
  }

  static create(
    providerId: string,
    definition: DataSetDefinition,
    actorId: string | null,
  ): DataSet {
    const clean = checked(definition);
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

  /**
   * New name and columns. Rows already uploaded keep their values under the
   * names they were uploaded with until the next upload.
   */
  redefine(definition: DataSetDefinition, actorId: string | null): void {
    const clean = checked(definition);
    this.props.name = clean.name;
    this.props.columns = clean.columns;
    this.touch(actorId);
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
