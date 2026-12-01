import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PersistenceMapper } from '#core/application/mapper.js';
import type { EntityMetadata } from '#core/domain/base.entity.js';
import {
  PrismaBaseRepository,
  type PrismaDelegate,
  type QuerySpec,
} from '#core/infrastructure/prisma/prisma-base.repository.js';
import { PrismaService, type DbClient } from '#core/infrastructure/prisma/prisma.service.js';
import { parseColumns } from '#modules/lending/domain/data-provisioning.js';
import type { DocumentKind } from '#modules/lending/domain/document-kinds.js';
import { parseDocumentTypeIds } from '#modules/lending/domain/document-requirements.js';
import type { ListEntry } from '#modules/lending/domain/eligibility-list.js';
import { toCents } from '#modules/lending/domain/money.js';
import {
  loanCycleUnreadable,
  parseLoanCycle,
  type ScoringParameterDefinition,
} from '#modules/lending/domain/scoring.js';
import {
  INTEREST_BASES,
  INTEREST_TYPES,
  parsePenaltyRules,
  SERVICE_FEE_TYPES,
  type InterestBasis,
  type InterestType,
  type ServiceFeeType,
} from '#modules/lending/domain/terms.js';
import { parseJson } from '#modules/lending/domain/validation.js';
import type {
  DataSetRepository,
  DataUploadRecord,
  DocumentTypeRepository,
  EligibilityListRepository,
  ProductRepository,
  ProviderRepository,
  ScoringModelRepository,
  StoredScoringParameter,
  TaxRuleRepository,
  TermsRepository,
  TermsVersionRecord,
} from '../domain/catalogue.repositories.js';
import { DataSet } from '../domain/data-set.entity.js';
import { DocumentType } from '../domain/document-type.entity.js';
import { EligibilityList } from '../domain/eligibility-list.entity.js';
import { LoanProduct, type ProductStatus } from '../domain/product.entity.js';
import { LoanProvider } from '../domain/provider.entity.js';
import { TaxRule } from '../domain/tax-rule.entity.js';

type BaseColumns = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string | null;
  updatedBy: string | null;
  version: number;
  deletedAt: Date | null;
  deletedBy: string | null;
};

const meta = (r: BaseColumns): EntityMetadata => ({
  id: r.id,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  createdBy: r.createdBy,
  updatedBy: r.updatedBy,
  version: r.version,
  deletedAt: r.deletedAt,
  deletedBy: r.deletedBy,
});

/** A stored decimal as the text staff typed: 2.500000 → "2.5". */
export function decimalText(value: { toString(): string }): string {
  const text = value.toString();
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

const oneOf = <T extends string>(value: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback;

/** SQL Server allows 2,100 parameters per statement; an entry row uses five. */
const INSERT_CHUNK = 300;

// ── Providers ────────────────────────────────────────────────────────────────

type ProviderRecord = Prisma.LoanProviderGetPayload<object>;
type ProviderWrite = Prisma.LoanProviderUncheckedCreateInput;

class ProviderMapper extends PersistenceMapper<LoanProvider, ProviderRecord, ProviderWrite> {
  toDomain(r: ProviderRecord): LoanProvider {
    return LoanProvider.reconstitute(meta(r), {
      code: r.code,
      name: r.name,
      colorHex: r.colorHex,
      icon: r.icon,
      displayOrder: r.displayOrder,
      fundingAccountNo: r.fundingAccountNo,
      collectionAccountNo: r.collectionAccountNo,
      nplThresholdDays: r.nplThresholdDays,
      status: r.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      reservedFunds: toCents(r.reservedFunds),
    });
  }

  /** `reservedFunds` is never written here: origination moves it under the funds lock. */
  toPersistence(p: LoanProvider): ProviderWrite {
    return { ...p.metadata, ...p.details() };
  }
}

@Injectable()
export class PrismaProviderRepository
  extends PrismaBaseRepository<LoanProvider, ProviderRecord, ProviderWrite>
  implements ProviderRepository
{
  protected readonly resourceName = 'LoanProvider';
  protected readonly mapper = new ProviderMapper();
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name', code: 'code', displayOrder: 'displayOrder' },
    filterable: { status: { column: 'status', type: 'string' } },
    searchable: ['name', 'code'],
    defaultSort: [{ field: 'displayOrder', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.loanProvider;
  }

  findClash(code: string, name: string, exceptId?: string): Promise<LoanProvider | null> {
    return this.findOneWhere({
      OR: [{ code }, { name }],
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    });
  }

  async list(onlyId?: string | null): Promise<LoanProvider[]> {
    const rows = await this.db.loanProvider.findMany({
      where: { deletedAt: null, ...(onlyId ? { id: onlyId } : {}) },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  activeProductCount(providerId: string): Promise<number> {
    return this.db.loanProduct.count({ where: { providerId, status: 'ACTIVE', deletedAt: null } });
  }
}

// ── Products ─────────────────────────────────────────────────────────────────

const productInclude = {
  tiers: { orderBy: { minScore: 'asc' } },
} satisfies Prisma.LoanProductInclude;
type ProductRecord = Prisma.LoanProductGetPayload<{ include: typeof productInclude }>;
type ProductWrite = Prisma.LoanProductUncheckedCreateInput;

class ProductMapper extends PersistenceMapper<LoanProduct, ProductRecord, ProductWrite> {
  toDomain(r: ProductRecord): LoanProduct {
    const filter = parseJson(r.eligibilityFilter, null);
    return LoanProduct.reconstitute(meta(r), {
      providerId: r.providerId,
      code: r.code,
      name: r.name,
      description: r.description,
      status: oneOf<ProductStatus>(r.status, ['DRAFT', 'ACTIVE', 'INACTIVE'], 'DRAFT'),
      minAmount: decimalText(r.minAmount),
      maxAmount: decimalText(r.maxAmount),
      durationDays: r.durationDays,
      installmentCount: r.installmentCount,
      serviceFeeType: oneOf<ServiceFeeType>(r.serviceFeeType, SERVICE_FEE_TYPES, 'NONE'),
      serviceFeeValue: decimalText(r.serviceFeeValue),
      interestType: oneOf<InterestType>(r.interestType, INTEREST_TYPES, 'NONE'),
      interestValue: decimalText(r.interestValue),
      interestBasis: oneOf<InterestBasis>(r.interestBasis, INTEREST_BASES, 'SIMPLE'),
      accrueInterestAfterMaturity: r.accrueInterestAfterMaturity,
      penaltyRules: parsePenaltyRules(r.penaltyRules),
      allowConcurrentLoans: r.allowConcurrentLoans,
      requiresReview: r.requiresReview,
      requiresScoring: r.requiresScoring,
      documentTypeIds: parseDocumentTypeIds(r.documentTypeIds),
      eligibilityFilter:
        filter && typeof filter === 'object' && !Array.isArray(filter)
          ? (filter as Record<string, string>)
          : null,
      eligibilityListId: r.eligibilityListId,
      cycleConfig: parseLoanCycle(r.cycleConfig),
      tiers: r.tiers.map((t) => ({
        minScore: t.minScore,
        maxScore: t.maxScore,
        maxAmount: decimalText(t.maxAmount),
      })),
      legacyRequiredDocuments: r.requiredDocuments,
      cycleUnreadable: loanCycleUnreadable(r.cycleConfig),
    });
  }

  toPersistence(p: LoanProduct): ProductWrite {
    const s = p.snapshot();
    return {
      ...p.metadata,
      providerId: s.providerId,
      code: s.code,
      name: s.name,
      description: s.description,
      status: s.status,
      minAmount: s.minAmount,
      maxAmount: s.maxAmount,
      durationDays: s.durationDays,
      installmentCount: s.installmentCount,
      serviceFeeType: s.serviceFeeType,
      serviceFeeValue: s.serviceFeeValue,
      interestType: s.interestType,
      interestValue: s.interestValue,
      interestBasis: s.interestBasis,
      accrueInterestAfterMaturity: s.accrueInterestAfterMaturity,
      penaltyRules: JSON.stringify(s.penaltyRules),
      allowConcurrentLoans: s.allowConcurrentLoans,
      requiresReview: s.requiresReview,
      requiresScoring: s.requiresScoring,
      requiredDocuments: s.legacyRequiredDocuments,
      documentTypeIds: JSON.stringify(s.documentTypeIds),
      eligibilityFilter: s.eligibilityFilter ? JSON.stringify(s.eligibilityFilter) : null,
      eligibilityListId: s.eligibilityListId,
      cycleConfig: s.cycleConfig ? JSON.stringify(s.cycleConfig) : null,
    };
  }
}

@Injectable()
export class PrismaProductRepository
  extends PrismaBaseRepository<LoanProduct, ProductRecord, ProductWrite>
  implements ProductRepository
{
  protected readonly resourceName = 'LoanProduct';
  protected readonly mapper = new ProductMapper();
  protected override readonly include = productInclude;
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name', code: 'code', createdAt: 'createdAt' },
    filterable: {
      status: { column: 'status', type: 'string' },
      providerId: { column: 'providerId', type: 'string' },
    },
    searchable: ['name', 'code'],
    defaultSort: [{ field: 'name', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.loanProduct;
  }

  /** Tiers are part of the product: rewritten with it, in the same transaction. */
  private async writeTiers(product: LoanProduct): Promise<void> {
    await this.db.loanAmountTier.deleteMany({ where: { productId: product.id } });
    if (product.tiers.length) {
      await this.db.loanAmountTier.createMany({
        data: product.tiers.map((t) => ({
          productId: product.id,
          minScore: t.minScore,
          maxScore: t.maxScore,
          maxAmount: t.maxAmount,
        })),
      });
    }
  }

  protected override afterSave(product: LoanProduct): Promise<void> {
    return this.writeTiers(product);
  }

  protected override afterUpdate(product: LoanProduct): Promise<void> {
    return this.writeTiers(product);
  }

  async list(where: { providerId?: string; status?: string }): Promise<LoanProduct[]> {
    const rows = await this.db.loanProduct.findMany({
      where: { deletedAt: null, ...where },
      include: productInclude,
      orderBy: [{ provider: { name: 'asc' } }, { name: 'asc' }],
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  findClash(providerId: string, code: string, name: string, exceptId?: string) {
    return this.findOneWhere({
      providerId,
      OR: [{ code }, { name }],
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    });
  }

  countUsingDocumentType(documentTypeId: string): Promise<number> {
    return this.db.loanProduct.count({
      where: { deletedAt: null, documentTypeIds: { contains: `"${documentTypeId}"` } },
    });
  }

  async visibleTo(phoneNumbers: readonly string[], providerId?: string): Promise<LoanProduct[]> {
    const rows = await this.db.loanProduct.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        provider: { status: 'ACTIVE', deletedAt: null },
        ...(providerId ? { providerId } : {}),
        OR: [
          { eligibilityListId: null },
          { eligibilityList: { entries: { some: { phoneNumber: { in: [...phoneNumbers] } } } } },
        ],
      },
      include: productInclude,
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  countUsingScoring(providerId: string): Promise<number> {
    return this.db.loanProduct.count({
      where: { providerId, requiresScoring: true, deletedAt: null },
    });
  }
}

// ── Taxes ────────────────────────────────────────────────────────────────────

type TaxRecord = Prisma.TaxRuleGetPayload<object>;
type TaxWrite = Prisma.TaxRuleUncheckedCreateInput;

class TaxMapper extends PersistenceMapper<TaxRule, TaxRecord, TaxWrite> {
  toDomain(r: TaxRecord): TaxRule {
    return TaxRule.reconstitute(meta(r), {
      name: r.name,
      ratePercent: decimalText(r.ratePercent),
      appliesToFee: r.appliesToFee,
      appliesToInterest: r.appliesToInterest,
      appliesToPenalty: r.appliesToPenalty,
      status: r.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    });
  }

  toPersistence(t: TaxRule): TaxWrite {
    return { ...t.metadata, ...t.details() };
  }
}

@Injectable()
export class PrismaTaxRuleRepository
  extends PrismaBaseRepository<TaxRule, TaxRecord, TaxWrite>
  implements TaxRuleRepository
{
  protected readonly resourceName = 'TaxRule';
  protected readonly mapper = new TaxMapper();
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name' },
    filterable: { status: { column: 'status', type: 'string' } },
    searchable: ['name'],
    defaultSort: [{ field: 'name', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.taxRule;
  }

  async list(): Promise<TaxRule[]> {
    const rows = await this.db.taxRule.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  async active(): Promise<TaxRule[]> {
    const rows = await this.db.taxRule.findMany({ where: { deletedAt: null, status: 'ACTIVE' } });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  findByName(name: string, exceptId?: string) {
    return this.findOneWhere({ name, ...(exceptId ? { NOT: { id: exceptId } } : {}) });
  }
}

// ── Document types ───────────────────────────────────────────────────────────

type DocTypeRecord = Prisma.DocumentTypeGetPayload<object>;
type DocTypeWrite = Prisma.DocumentTypeUncheckedCreateInput;

class DocTypeMapper extends PersistenceMapper<DocumentType, DocTypeRecord, DocTypeWrite> {
  toDomain(r: DocTypeRecord): DocumentType {
    return DocumentType.reconstitute(meta(r), {
      scope: r.scope === 'GLOBAL' ? 'GLOBAL' : 'PRODUCT',
      providerId: r.providerId,
      name: r.name,
      description: r.description,
      kind: r.kind as DocumentKind,
      requiresExpiry: r.requiresExpiry,
      askAboveAmount: r.askAboveAmount === null ? null : decimalText(r.askAboveAmount),
      status: r.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      sortOrder: r.sortOrder,
    });
  }

  toPersistence(d: DocumentType): DocTypeWrite {
    return { ...d.metadata, ...d.details() };
  }
}

@Injectable()
export class PrismaDocumentTypeRepository
  extends PrismaBaseRepository<DocumentType, DocTypeRecord, DocTypeWrite>
  implements DocumentTypeRepository
{
  protected readonly resourceName = 'DocumentType';
  protected readonly mapper = new DocTypeMapper();
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name', sortOrder: 'sortOrder' },
    filterable: { scope: { column: 'scope', type: 'string' } },
    searchable: ['name'],
    defaultSort: [{ field: 'sortOrder', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.documentType;
  }

  async list(where: {
    providerScope?: string | null;
    scope?: 'GLOBAL' | 'PRODUCT';
    providerIds?: string[];
  }): Promise<DocumentType[]> {
    const rows = await this.db.documentType.findMany({
      where: {
        deletedAt: null,
        ...(where.scope ? { scope: where.scope } : {}),
        ...(where.providerIds ? { providerId: { in: where.providerIds } } : {}),
        ...(where.providerScope
          ? { OR: [{ scope: 'GLOBAL' }, { providerId: where.providerScope }] }
          : {}),
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  async byIds(ids: readonly string[]): Promise<DocumentType[]> {
    if (!ids.length) return [];
    const rows = await this.db.documentType.findMany({ where: { id: { in: [...ids] } } });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  async nameTaken(name: string, providerId: string | null, exceptId?: string): Promise<boolean> {
    const clash = await this.db.documentType.findFirst({
      where: { name, providerId, deletedAt: null, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    return Boolean(clash);
  }

  async approvedDocumentCounts(ids: readonly string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const rows = await this.db.borrowerDocument.groupBy({
      by: ['documentTypeId'],
      where: { documentTypeId: { in: [...ids] }, status: 'APPROVED' },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.documentTypeId, r._count._all]));
  }
}

// ── Eligibility lists ────────────────────────────────────────────────────────

const listInclude = {
  _count: { select: { entries: true, products: true } },
} satisfies Prisma.EligibilityListInclude;
type ListRecord = Prisma.EligibilityListGetPayload<{ include: typeof listInclude }>;
type ListWrite = Prisma.EligibilityListUncheckedCreateInput;

class ListMapper extends PersistenceMapper<EligibilityList, ListRecord, ListWrite> {
  toDomain(r: ListRecord): EligibilityList {
    return EligibilityList.reconstitute(
      meta({ ...r, createdBy: r.createdById, updatedBy: r.updatedById }),
      {
        providerId: r.providerId,
        name: r.name,
        description: r.description,
        fileName: r.fileName,
        createdByName: r.createdBy,
        updatedByName: r.updatedBy ?? r.createdBy,
        entryCount: r._count.entries,
        productCount: r._count.products,
      },
    );
  }

  /** The table keeps the author's id and name side by side. */
  toPersistence(l: EligibilityList): ListWrite {
    const m = l.metadata;
    return {
      id: m.id,
      createdAt: m.createdAt,
      updatedAt: m.updatedAt,
      version: m.version,
      deletedAt: m.deletedAt,
      deletedBy: m.deletedBy,
      createdById: m.createdBy ?? 'SYSTEM',
      updatedById: m.updatedBy,
      providerId: l.providerId,
      name: l.name,
      description: l.description,
      fileName: l.fileName,
      createdBy: l.createdByName,
      updatedBy: l.updatedByName,
    };
  }
}

@Injectable()
export class PrismaEligibilityListRepository
  extends PrismaBaseRepository<EligibilityList, ListRecord, ListWrite>
  implements EligibilityListRepository
{
  protected readonly resourceName = 'EligibilityList';
  protected readonly mapper = new ListMapper();
  protected override readonly include = listInclude;
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name', updatedAt: 'updatedAt' },
    filterable: { providerId: { column: 'providerId', type: 'string' } },
    searchable: ['name'],
    defaultSort: [{ field: 'name', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.eligibilityList;
  }

  async list(providerId: string): Promise<EligibilityList[]> {
    const rows = await this.db.eligibilityList.findMany({
      where: { providerId, deletedAt: null },
      include: listInclude,
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  async nameTaken(providerId: string, name: string, exceptId?: string): Promise<boolean> {
    const clash = await this.db.eligibilityList.findFirst({
      where: { providerId, name, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
      select: { id: true },
    });
    return Boolean(clash);
  }

  async phoneNumbers(listId: string): Promise<string[]> {
    const rows = await this.db.eligibilityListEntry.findMany({
      where: { listId },
      select: { phoneNumber: true },
    });
    return rows.map((r) => r.phoneNumber);
  }

  entries(listId: string): Promise<ListEntry[]> {
    return this.db.eligibilityListEntry.findMany({
      where: { listId },
      orderBy: { createdAt: 'asc' },
      select: { phoneNumber: true, fullName: true },
    });
  }

  async writeEntries(
    listId: string,
    entries: readonly ListEntry[],
    mode: 'replace' | 'append',
  ): Promise<void> {
    if (mode === 'replace') await this.db.eligibilityListEntry.deleteMany({ where: { listId } });
    for (let i = 0; i < entries.length; i += INSERT_CHUNK) {
      await this.db.eligibilityListEntry.createMany({
        data: entries
          .slice(i, i + INSERT_CHUNK)
          .map((e) => ({ listId, phoneNumber: e.phoneNumber, fullName: e.fullName })),
      });
    }
  }

  entryCount(listId: string): Promise<number> {
    return this.db.eligibilityListEntry.count({ where: { listId } });
  }

  async isOnList(listId: string, phoneNumbers: readonly string[]): Promise<boolean> {
    if (phoneNumbers.length === 0) return false;
    const hit = await this.db.eligibilityListEntry.findFirst({
      where: { listId, phoneNumber: { in: [...phoneNumbers] } },
      select: { id: true },
    });
    return Boolean(hit);
  }

  async productNames(listId: string): Promise<string[]> {
    const rows = await this.db.loanProduct.findMany({
      where: { eligibilityListId: listId, deletedAt: null },
      select: { name: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => r.name);
  }
}

// ── Data sets (scoring data) ─────────────────────────────────────────────────

const dataSetInclude = {
  uploads: { orderBy: { createdAt: 'desc' }, take: 3 },
  _count: { select: { rows: true } },
} satisfies Prisma.DataProvisioningConfigInclude;
type DataSetRecord = Prisma.DataProvisioningConfigGetPayload<{ include: typeof dataSetInclude }>;
type DataSetWrite = Prisma.DataProvisioningConfigUncheckedCreateInput;

class DataSetMapper extends PersistenceMapper<DataSet, DataSetRecord, DataSetWrite> {
  toDomain(r: DataSetRecord): DataSet {
    return DataSet.reconstitute(meta(r), {
      providerId: r.providerId,
      name: r.name,
      columns: parseColumns(r.columns),
      rowCount: r._count.rows,
      recentUploads: r.uploads.map((u) => ({
        id: u.id,
        fileName: u.fileName,
        totalRows: u.totalRows,
        acceptedRows: u.acceptedRows,
        rejectedRows: u.rejectedRows,
        uploadedBy: u.uploadedBy,
        createdAt: u.createdAt,
      })),
    });
  }

  toPersistence(d: DataSet): DataSetWrite {
    return {
      ...d.metadata,
      providerId: d.providerId,
      name: d.name,
      columns: JSON.stringify(d.columns),
    };
  }
}

@Injectable()
export class PrismaDataSetRepository
  extends PrismaBaseRepository<DataSet, DataSetRecord, DataSetWrite>
  implements DataSetRepository
{
  protected readonly resourceName = 'DataProvisioningConfig';
  protected readonly mapper = new DataSetMapper();
  protected override readonly include = dataSetInclude;
  protected readonly querySpec: QuerySpec = {
    sortable: { name: 'name' },
    filterable: { providerId: { column: 'providerId', type: 'string' } },
    searchable: ['name'],
    defaultSort: [{ field: 'name', direction: 'asc' }],
  };

  constructor(prisma: PrismaService) {
    super(prisma);
  }

  protected delegate(db: DbClient): PrismaDelegate {
    return db.dataProvisioningConfig;
  }

  async list(providerId: string): Promise<DataSet[]> {
    const rows = await this.db.dataProvisioningConfig.findMany({
      where: { providerId, deletedAt: null },
      include: dataSetInclude,
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => this.mapper.toDomain(r));
  }

  async nameTaken(providerId: string, name: string, exceptId?: string): Promise<boolean> {
    const clash = await this.db.dataProvisioningConfig.findFirst({
      where: { providerId, name, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    return Boolean(clash);
  }

  async removeWithData(id: string): Promise<void> {
    await this.db.borrowerDataRow.deleteMany({ where: { configId: id } });
    await this.db.dataUpload.deleteMany({ where: { configId: id } });
    await this.db.dataProvisioningConfig.delete({ where: { id } });
  }

  async recordUpload(upload: DataUploadRecord): Promise<string> {
    const created = await this.db.dataUpload.create({ data: upload, select: { id: true } });
    return created.id;
  }

  async upsertRows(
    configId: string,
    uploadId: string,
    rows: ReadonlyArray<{ borrowerKey: string; data: Record<string, unknown> }>,
  ): Promise<void> {
    for (const row of rows) {
      await this.db.borrowerDataRow.upsert({
        where: { configId_borrowerKey: { configId, borrowerKey: row.borrowerKey } },
        create: { configId, uploadId, borrowerKey: row.borrowerKey, data: JSON.stringify(row.data) },
        update: { uploadId, data: JSON.stringify(row.data) },
      });
    }
  }
}

// ── Scoring models ───────────────────────────────────────────────────────────

@Injectable()
export class PrismaScoringModelRepository implements ScoringModelRepository {
  constructor(private readonly prisma: PrismaService) {}

  async get(providerId: string): Promise<StoredScoringParameter[]> {
    const rows = await this.prisma.db.scoringParameter.findMany({
      where: { providerId },
      orderBy: { sortOrder: 'asc' },
      include: { rules: true },
    });
    return rows.map((p) => ({
      name: p.name,
      weight: p.weight,
      sortOrder: p.sortOrder,
      rules: p.rules.map((r) => ({
        field: r.field,
        operator: r.operator,
        value: r.value,
        score: r.score,
      })),
    }));
  }

  async replace(providerId: string, parameters: readonly ScoringParameterDefinition[]) {
    const db = this.prisma.db;
    const existing = await db.scoringParameter.findMany({ where: { providerId }, select: { id: true } });
    if (existing.length) {
      await db.scoringRule.deleteMany({ where: { parameterId: { in: existing.map((e) => e.id) } } });
      await db.scoringParameter.deleteMany({ where: { providerId } });
    }
    for (const [index, parameter] of parameters.entries()) {
      await db.scoringParameter.create({
        data: {
          providerId,
          name: parameter.name,
          weight: parameter.weight,
          sortOrder: index,
          rules: {
            create: parameter.rules.map((r) => ({
              field: r.field,
              operator: r.operator,
              value: r.value,
              score: r.score,
            })),
          },
        },
      });
    }
  }

  async hasModel(providerId: string): Promise<boolean> {
    return (await this.prisma.db.scoringParameter.count({ where: { providerId } })) > 0;
  }
}

// ── Terms & conditions ───────────────────────────────────────────────────────

@Injectable()
export class PrismaTermsRepository implements TermsRepository {
  constructor(private readonly prisma: PrismaService) {}

  active(providerId: string): Promise<TermsVersionRecord | null> {
    return this.prisma.db.termsVersion.findFirst({
      where: { providerId, isActive: true },
      orderBy: { version: 'desc' },
    });
  }

  recent(providerId: string, take: number): Promise<TermsVersionRecord[]> {
    return this.prisma.db.termsVersion.findMany({
      where: { providerId },
      orderBy: { version: 'desc' },
      take,
    });
  }

  async publish(providerId: string, content: string): Promise<TermsVersionRecord> {
    const db = this.prisma.db;
    const latest = await db.termsVersion.findFirst({
      where: { providerId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    await db.termsVersion.updateMany({
      where: { providerId, isActive: true },
      data: { isActive: false },
    });
    return db.termsVersion.create({
      data: { providerId, version: (latest?.version ?? 0) + 1, content, isActive: true },
    });
  }
}
