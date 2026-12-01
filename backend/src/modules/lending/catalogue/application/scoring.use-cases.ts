import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ValidationError } from '#core/domain/errors/app-error.js';
import {
  dataSetChangeProblems,
  parseUpload,
  readSampleColumns,
  UploadError,
  type DataSetDefinition,
  type ModelRuleUse,
} from '#modules/lending/domain/data-provisioning.js';
import { ACTIVE_NAME_MESSAGE, hasActiveExtension } from '#core/domain/uploads.js';
import { cleanFileName } from '#modules/lending/domain/document-files.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import {
  normalizeFieldName,
  normalizeScoringModel,
  scoringModelIssues,
  type ScoringParameterDefinition,
  type ScoringParameterDraft,
} from '#modules/lending/domain/scoring.js';
import {
  buildFieldCatalogue,
  CORE_BANKING_FIELDS,
  findField,
  modelFieldIssues,
  oneFieldPerParameter,
  type ScoringField,
} from '#modules/lending/domain/scoring-fields.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  SPREADSHEET_READER,
  type SpreadsheetReader,
} from '#modules/lending/kernel/application/ports/spreadsheet-reader.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import {
  DATA_SETS,
  PRODUCTS,
  PROVIDERS,
  SCORING_MODELS,
  type DataSetRepository,
  type ProductRepository,
  type ProviderRepository,
  type ScoringModelRepository,
  type StoredScoringParameter,
} from '../domain/catalogue.repositories.js';
import { DataSet } from '../domain/data-set.entity.js';
import { CATALOGUE_QUERIES, type CatalogueQueries } from './ports/catalogue-queries.port.js';
import type { UploadedFile } from './eligibility-lists.use-cases.js';

/** Rows looked at when collecting the values a text field takes. */
const SAMPLE_ROWS = 2000;
/** More distinct values than this, and the field is typed rather than picked. */
const MAX_OPTIONS = 40;
/** Rows written per transaction, so a large file is not one enormous transaction. */
const UPSERT_CHUNK = 250;

export interface ScoringModelView {
  parameters: Array<{
    field: string;
    weight: number;
    rules: Array<{ field: string; operator: string; value: string; score: number }>;
  }>;
  /** A stored parameter mixed fields and was split for the editor. */
  split: boolean;
}

/**
 * Credit scoring set-up per provider: the field list it may score on, the
 * scoring model (maker–checker), and the borrower data sets it uploads.
 */
@Injectable()
export class ScoringUseCases {
  constructor(
    @Inject(SCORING_MODELS) private readonly models: ScoringModelRepository,
    @Inject(DATA_SETS) private readonly dataSets: DataSetRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(CATALOGUE_QUERIES) private readonly queries: CatalogueQueries,
    @Inject(SPREADSHEET_READER) private readonly spreadsheets: SpreadsheetReader,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
  ) {}

  async assertProvider(principal: Principal, providerId: string): Promise<string> {
    assertWholeProvider(principal, providerId, 'Provider');
    const provider = await this.providers.findById(providerId);
    if (!provider) throw new ApiError(404, 'Provider not found.');
    return provider.name;
  }

  storedModel(providerId: string): Promise<StoredScoringParameter[]> {
    return this.models.get(providerId);
  }

  /** The model as the editor shows it: one field per parameter. */
  async model(providerId: string): Promise<ScoringModelView> {
    const stored = await this.models.get(providerId);
    return oneFieldPerParameter(stored);
  }

  dataSetList(providerId: string): Promise<DataSet[]> {
    return this.dataSets.list(providerId);
  }

  /**
   * Everything this provider's rules may use, with the values each text field
   * has actually taken — so "Sector is one of …" is ticked from the sectors in
   * the uploads, not typed and hoped to match.
   */
  async fieldCatalogue(providerId: string): Promise<ScoringField[]> {
    const sets = await this.dataSets.list(providerId);
    const definitions = sets.map((s) => ({ name: s.name, columns: [...s.columns] }));
    const textKeys = new Set([
      ...CORE_BANKING_FIELDS.filter((f) => f.type === 'text').map((f) => normalizeFieldName(f.key)),
      ...definitions.flatMap((s) =>
        s.columns
          .filter((c) => c.type === 'string' && !c.isIdentifier)
          .map((c) => normalizeFieldName(c.name)),
      ),
    ]);
    const samples = await this.queries.scoringSamples(
      providerId,
      sets.map((s) => s.id),
      SAMPLE_ROWS,
    );
    const found = new Map<string, Map<string, string>>();
    const take = (json: string) => {
      try {
        for (const [key, value] of Object.entries(JSON.parse(json) as Record<string, unknown>)) {
          const normalized = normalizeFieldName(key);
          if (!textKeys.has(normalized) || typeof value !== 'string' || !value.trim()) continue;
          const values = found.get(normalized) ?? new Map<string, string>();
          if (values.size > MAX_OPTIONS) continue;
          const text = value.trim();
          if (!values.has(text.toLowerCase())) values.set(text.toLowerCase(), text);
          found.set(normalized, values);
        }
      } catch {
        // An unreadable stored row contributes nothing.
      }
    };
    samples.profiles.forEach(take);
    samples.rows.forEach(take);
    const options: Record<string, string[]> = {};
    for (const [key, values] of found) {
      if (values.size <= MAX_OPTIONS) {
        options[key] = [...values.values()].sort((a, b) => a.localeCompare(b));
      }
    }
    return buildFieldCatalogue(definitions, options);
  }

  /**
   * A model ready to request: validated, its fields checked against the
   * provider's list, stored under each field's key and labelled as the list
   * shows it.
   */
  async prepareModel(
    providerId: string,
    drafts: readonly ScoringParameterDraft[],
  ): Promise<ScoringParameterDefinition[]> {
    const issues = scoringModelIssues(drafts);
    if (issues.length) throw new ValidationError(issues.map((i) => ({ ...i, field: `parameters.${i.field}` })));
    const parameters = normalizeScoringModel(drafts);
    const catalogue = await this.fieldCatalogue(providerId);
    const fieldIssues = modelFieldIssues(parameters, catalogue);
    if (fieldIssues.length) {
      throw new ValidationError(
        fieldIssues.map((i) => ({ field: ['parameters', ...i.path].join('.'), message: i.message })),
      );
    }
    return parameters.map((p) => {
      const field = findField(catalogue, p.field)!;
      return {
        ...p,
        field: field.key,
        name: field.label,
        rules: p.rules.map((r) => ({ ...r, field: field.key })),
      };
    });
  }

  /** Applied on approval; the field list is checked again (a column may have gone). */
  replaceModel(providerId: string, parameters: readonly ScoringParameterDefinition[]) {
    return this.tx.run(async () => {
      if (!(await this.providers.exists(providerId))) throw new ApiError(404, 'Provider not found.');
      const [issue] = modelFieldIssues([...parameters], await this.fieldCatalogue(providerId));
      if (issue) throw new ApiError(409, issue.message);
      await this.models.replace(providerId, parameters);
    });
  }

  /** Products of the provider that use the score. */
  productsUsingScoring(providerId: string): Promise<number> {
    return this.products.countUsingScoring(providerId);
  }

  async createDataSet(principal: Principal, providerId: string, definition: DataSetDefinition): Promise<DataSet> {
    await this.assertProvider(principal, providerId);
    const dataSet = DataSet.create(providerId, definition, principal.userId);
    if (await this.dataSets.nameTaken(providerId, dataSet.name)) {
      throw new ApiError(409, 'A data set with this name already exists.', 'name');
    }
    const saved = await this.dataSets.save(dataSet);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'DATA_CONFIG_CREATED',
      entity: 'DataProvisioningConfig',
      entityId: saved.id,
      details: definition,
    });
    return saved;
  }

  /** The rules of the provider's model, as far as the columns they read are concerned. */
  private async modelRules(providerId: string): Promise<ModelRuleUse[]> {
    return (await this.models.get(providerId)).flatMap((p) => p.rules);
  }

  /**
   * Renames a data set or changes its columns (as Gebeya's data types are
   * edited). Refused while the scoring model reads a column that would go,
   * change type or lose a value a rule uses: that is a model change, which a
   * second person approves. Rows already uploaded keep their values under the
   * names they had until the next upload.
   */
  async updateDataSet(
    principal: Principal,
    id: string,
    input: DataSetDefinition & { version: number },
  ): Promise<DataSet> {
    return this.tx.run(async () => {
      const dataSet = await this.dataSets.findById(id);
      if (!dataSet) throw new ApiError(404, 'Data set not found.');
      assertWholeProvider(principal, dataSet.providerId, 'Data set');
      if (!dataSet.assertVersion(input.version)) {
        throw new ApiError(
          409,
          'Someone changed this data set in the meantime. Reload it and try again.',
        );
      }
      const before = { name: dataSet.name, columns: [...dataSet.columns] };
      dataSet.redefine({ name: input.name, columns: input.columns }, principal.userId);
      if (await this.dataSets.nameTaken(dataSet.providerId, dataSet.name, dataSet.id)) {
        throw new ApiError(409, 'A data set with this name already exists.', 'name');
      }
      const problems = dataSetChangeProblems(
        before.columns,
        dataSet.columns,
        await this.modelRules(dataSet.providerId),
      );
      if (problems.length) throw new ApiError(409, problems.join(' '), 'columns');
      const saved = await this.dataSets.update(dataSet);
      await this.audit.record({
        actorId: principal.userId,
        actorName: principal.username,
        action: 'DATA_CONFIG_UPDATED',
        entity: 'DataProvisioningConfig',
        entityId: saved.id,
        details: { before, after: { name: saved.name, columns: saved.columns } },
      });
      return saved;
    });
  }

  /** Deletes a data set with its rows; refused while the scoring model reads any of its columns. */
  async deleteDataSet(principal: Principal, id: string): Promise<DataSet> {
    return this.tx.run(async () => {
      const dataSet = await this.dataSets.findById(id);
      if (!dataSet) throw new ApiError(404, 'Data set not found.');
      assertWholeProvider(principal, dataSet.providerId, 'Data set');
      const problems = dataSetChangeProblems(
        dataSet.columns,
        null,
        await this.modelRules(dataSet.providerId),
      );
      if (problems.length) throw new ApiError(409, problems.join(' '));
      await this.dataSets.removeWithData(dataSet.id);
      await this.audit.record({
        actorId: principal.userId,
        actorName: principal.username,
        action: 'DATA_CONFIG_DELETED',
        entity: 'DataProvisioningConfig',
        entityId: dataSet.id,
        details: { name: dataSet.name, columns: dataSet.columns, rows: dataSet.rowCount },
      });
      return dataSet;
    });
  }

  /**
   * The columns of a sample file, to start a data set from (as Gebeya does):
   * names from the header row, types guessed from the first rows, the phone
   * column as the identifier. Nothing is stored.
   */
  async sampleColumns(principal: Principal, providerId: string, file: UploadedFile) {
    await this.assertProvider(principal, providerId);
    if (hasActiveExtension(file.name)) throw new ApiError(400, ACTIVE_NAME_MESSAGE, 'file');
    try {
      return readSampleColumns(file.bytes, file.name, (b) => this.spreadsheets.rows(b));
    } catch (error) {
      if (error instanceof UploadError) throw new ApiError(400, error.message, 'file');
      throw error;
    }
  }

  /**
   * Loads borrower data into a data set. A row replaces the borrower's previous
   * row in this set; rejected rows are listed back with the reason.
   */
  async upload(principal: Principal, configId: string, file: UploadedFile) {
    const dataSet = await this.dataSets.findById(configId);
    if (!dataSet) throw new ApiError(404, 'Data set not found.');
    assertWholeProvider(principal, dataSet.providerId, 'Data set');

    if (hasActiveExtension(file.name)) throw new ApiError(400, ACTIVE_NAME_MESSAGE, 'file');
    let parsed;
    try {
      parsed = parseUpload(file.bytes, file.name, [...dataSet.columns], (b) => this.spreadsheets.rows(b));
    } catch (error) {
      if (error instanceof UploadError) throw new ApiError(400, error.message, 'file');
      throw error;
    }

    const fileName = cleanFileName(file.name);
    const uploadId = await this.dataSets.recordUpload({
      configId,
      fileName,
      totalRows: parsed.totalRows,
      acceptedRows: parsed.accepted.length,
      rejectedRows: parsed.rejections.length,
      rejections: parsed.rejections.length ? JSON.stringify(parsed.rejections.slice(0, 500)) : null,
      uploadedById: principal.userId,
      uploadedBy: principal.username,
    });
    for (let i = 0; i < parsed.accepted.length; i += UPSERT_CHUNK) {
      const chunk = parsed.accepted.slice(i, i + UPSERT_CHUNK);
      await this.tx.run(() => this.dataSets.upsertRows(configId, uploadId, chunk));
    }
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'DATA_UPLOADED',
      entity: 'DataProvisioningConfig',
      entityId: configId,
      details: {
        uploadId,
        fileName,
        totalRows: parsed.totalRows,
        accepted: parsed.accepted.length,
        rejected: parsed.rejections.length,
      },
    });
    return {
      accepted: parsed.accepted.length,
      rejected: parsed.rejections.length,
      totalRows: parsed.totalRows,
      rejections: parsed.rejections.slice(0, 100),
    };
  }
}
