import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import type { DataSet } from '../domain/data-set.entity.js';
import type { EligibilityList } from '../domain/eligibility-list.entity.js';
import type { LoanProduct } from '../domain/product.entity.js';
import type { LoanProvider } from '../domain/provider.entity.js';
import type { TaxRule } from '../domain/tax-rule.entity.js';
import type { DocumentTypeListItem } from '../application/document-types.use-cases.js';
import type { ProductListItem } from '../application/products.use-cases.js';
import { describeFee, describeInterest } from '../application/products.use-cases.js';
import type {
  DataSetDto,
  DocumentTypeDto,
  EligibilityListDto,
  ProductDto,
  ProductListItemDto,
  ProviderDto,
  TaxDto,
} from './catalogue.dto.js';

export const providerDto = (p: LoanProvider): ApiDto<typeof ProviderDto> => ({
  id: p.id,
  ...p.details(),
  reservedFunds: p.reservedFunds,
  version: p.version,
  updatedAt: p.updatedAt.toISOString(),
});

export const productDto = (p: LoanProduct): ApiDto<typeof ProductDto> => {
  const s = p.snapshot();
  return {
    id: p.id,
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
    penaltyRules: s.penaltyRules,
    allowConcurrentLoans: s.allowConcurrentLoans,
    requiresReview: s.requiresReview,
    requiresScoring: s.requiresScoring,
    documentTypeIds: s.documentTypeIds,
    eligibilityFilter: s.eligibilityFilter,
    eligibilityListId: s.eligibilityListId,
    cycleConfig: s.cycleConfig,
    tiers: s.tiers,
    version: p.version,
    updatedAt: p.updatedAt.toISOString(),
  };
};

export const productListItemDto = (item: ProductListItem): ApiDto<typeof ProductListItemDto> => {
  const dto = productDto(item.product);
  return {
    ...dto,
    provider: item.provider
      ? { name: item.provider.name, colorHex: item.provider.colorHex, icon: item.provider.icon }
      : null,
    serviceFee: describeFee(dto.serviceFeeType, dto.serviceFeeValue),
    interest: describeInterest(dto.interestType, dto.interestValue, dto.interestBasis),
    hasPenalties: dto.penaltyRules.length > 0,
    loanCount: item.figures.loanCount,
    openLoanCount: item.figures.openLoanCount,
  };
};

export const taxDto = (t: TaxRule): ApiDto<typeof TaxDto> => ({
  id: t.id,
  ...t.details(),
  version: t.version,
  updatedAt: t.updatedAt.toISOString(),
});

export const documentTypeDto = (item: DocumentTypeListItem): ApiDto<typeof DocumentTypeDto> => ({
  id: item.type.id,
  ...item.type.details(),
  providerName: item.providerName,
  approvedDocuments: item.approvedDocuments,
  products: item.products,
  version: item.type.version,
});

export const listDto = (l: EligibilityList): ApiDto<typeof EligibilityListDto> => ({
  id: l.id,
  providerId: l.providerId,
  name: l.name,
  description: l.description,
  fileName: l.fileName,
  entryCount: l.entryCount,
  productCount: l.productCount,
  updatedBy: l.updatedByName,
  updatedAt: l.updatedAt.toISOString(),
});

export const dataSetDto = (d: DataSet): ApiDto<typeof DataSetDto> => ({
  id: d.id,
  name: d.name,
  columns: d.columns.map((c) => ({ ...c, ...(c.options ? { options: [...c.options] } : {}) })),
  rowCount: d.rowCount,
  version: d.version,
  recentUploads: d.recentUploads.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
});
