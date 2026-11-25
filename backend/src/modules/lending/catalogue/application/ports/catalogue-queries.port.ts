import type { Cents } from '#modules/lending/domain/money.js';

export interface ProviderFigures {
  productCount: number;
  /** Of the whole provider; null where that is not for the reader. */
  cash: Cents | null;
  loansReceivable: Cents | null;
}

export interface ProductFigures {
  loanCount: number;
  openLoanCount: number;
  waitingApplications: number;
}

/** Counts and balances the catalogue screens show beside each record. Read-only. */
export interface CatalogueQueries {
  providerFigures(providerIds: readonly string[]): Promise<Map<string, ProviderFigures>>;
  /** Of the borrowers of these branches, or of every one. */
  productFigures(productIds: readonly string[], branches: readonly string[] | null): Promise<Map<string, ProductFigures>>;
  providerProducts(providerId: string): Promise<Array<{ id: string; name: string; code: string; status: string }>>;
  activeBorrowerCount(): Promise<number>;
  /**
   * Recent values for the scoring field list: stored core-banking profiles and
   * the provider's uploaded data rows (JSON text each), newest first.
   */
  scoringSamples(
    providerId: string,
    configIds: readonly string[],
    take: number,
  ): Promise<{ profiles: string[]; rows: string[] }>;
}

export const CATALOGUE_QUERIES = Symbol('CatalogueQueries');
