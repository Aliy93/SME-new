import type { FindOptions, Repository } from '#core/domain/repository.js';
import type { ListEntry } from '#modules/lending/domain/eligibility-list.js';
import type { ScoringParameterDefinition } from '#modules/lending/domain/scoring.js';
import type { DataSet } from './data-set.entity.js';
import type { DocumentType } from './document-type.entity.js';
import type { EligibilityList } from './eligibility-list.entity.js';
import type { LoanProduct } from './product.entity.js';
import type { LoanProvider } from './provider.entity.js';
import type { TaxRule } from './tax-rule.entity.js';

export interface ProviderRepository extends Repository<LoanProvider> {
  /** Another provider using this code or name (`exceptId` excluded). */
  findClash(code: string, name: string, exceptId?: string): Promise<LoanProvider | null>;
  list(onlyId?: string | null): Promise<LoanProvider[]>;
  activeProductCount(providerId: string): Promise<number>;
}

export interface ProductRepository extends Repository<LoanProduct> {
  list(where: { providerId?: string; status?: string }): Promise<LoanProduct[]>;
  findClash(
    providerId: string,
    code: string,
    name: string,
    exceptId?: string,
  ): Promise<LoanProduct | null>;
  /** Products listing a document type. */
  countUsingDocumentType(documentTypeId: string): Promise<number>;
  countUsingScoring(providerId: string): Promise<number>;
  /**
   * Active products of active providers a borrower may see: those with no
   * customer list, and those whose list holds one of the borrower's numbers.
   */
  visibleTo(phoneNumbers: readonly string[], providerId?: string): Promise<LoanProduct[]>;
}

export interface TaxRuleRepository extends Repository<TaxRule> {
  list(): Promise<TaxRule[]>;
  active(): Promise<TaxRule[]>;
  findByName(name: string, exceptId?: string): Promise<TaxRule | null>;
}

export interface DocumentTypeRepository extends Repository<DocumentType> {
  list(where: { providerScope?: string | null; scope?: 'GLOBAL' | 'PRODUCT'; providerIds?: string[] }): Promise<DocumentType[]>;
  byIds(ids: readonly string[]): Promise<DocumentType[]>;
  /** A type of the same name for the same owner (bank: providerId null). */
  nameTaken(name: string, providerId: string | null, exceptId?: string): Promise<boolean>;
  approvedDocumentCounts(ids: readonly string[]): Promise<Map<string, number>>;
}

export interface EligibilityListRepository extends Repository<EligibilityList> {
  list(providerId: string): Promise<EligibilityList[]>;
  nameTaken(providerId: string, name: string, exceptId?: string): Promise<boolean>;
  phoneNumbers(listId: string): Promise<string[]>;
  entries(listId: string): Promise<ListEntry[]>;
  /** Replaces every entry (replace) or adds new ones (append). */
  writeEntries(listId: string, entries: readonly ListEntry[], mode: 'replace' | 'append'): Promise<void>;
  entryCount(listId: string): Promise<number>;
  isOnList(listId: string, phoneNumbers: readonly string[]): Promise<boolean>;
  productNames(listId: string): Promise<string[]>;
}

export interface DataUploadRecord {
  configId: string;
  fileName: string;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  rejections: string | null;
  uploadedById: string;
  uploadedBy: string;
}

export interface DataSetRepository extends Repository<DataSet> {
  list(providerId: string): Promise<DataSet[]>;
  /** Another of the provider's data sets has this name (`exceptId`: the one being renamed). */
  nameTaken(providerId: string, name: string, exceptId?: string): Promise<boolean>;
  /** Deletes the data set with its rows and its upload history (scoring reads every row it keeps). */
  removeWithData(id: string): Promise<void>;
  recordUpload(upload: DataUploadRecord): Promise<string>;
  /** Upserts rows keyed by borrower (a row replaces the borrower's previous one). */
  upsertRows(
    configId: string,
    uploadId: string,
    rows: ReadonlyArray<{ borrowerKey: string; data: Record<string, unknown> }>,
  ): Promise<void>;
}

export interface StoredScoringParameter {
  name: string;
  weight: number;
  sortOrder: number;
  rules: Array<{ field: string; operator: string; value: string; score: number }>;
}

export interface ScoringModelRepository {
  get(providerId: string): Promise<StoredScoringParameter[]>;
  replace(providerId: string, parameters: readonly ScoringParameterDefinition[]): Promise<void>;
  hasModel(providerId: string): Promise<boolean>;
}

export interface TermsVersionRecord {
  id: string;
  providerId: string;
  version: number;
  content: string;
  isActive: boolean;
  publishedAt: Date;
}

export interface TermsRepository {
  active(providerId: string): Promise<TermsVersionRecord | null>;
  recent(providerId: string, take: number): Promise<TermsVersionRecord[]>;
  /** Publishes the next version and makes it the only active one. */
  publish(providerId: string, content: string): Promise<TermsVersionRecord>;
}

export type { FindOptions };

export const PROVIDERS = Symbol('ProviderRepository');
export const PRODUCTS = Symbol('ProductRepository');
export const TAX_RULES = Symbol('TaxRuleRepository');
export const DOCUMENT_TYPES = Symbol('DocumentTypeRepository');
export const ELIGIBILITY_LISTS = Symbol('EligibilityListRepository');
export const DATA_SETS = Symbol('DataSetRepository');
export const SCORING_MODELS = Symbol('ScoringModelRepository');
export const TERMS = Symbol('TermsRepository');
