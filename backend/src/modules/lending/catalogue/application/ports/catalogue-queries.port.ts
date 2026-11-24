import type { Cents } from '#modules/lending/domain/money.js';

export interface ProviderFigures {
  productCount: number;
  cash: Cents;
  loansReceivable: Cents;
}

export interface ProductFigures {
  loanCount: number;
  openLoanCount: number;
  waitingApplications: number;
}

/** Counts and balances the catalogue screens show beside each record. Read-only. */
export interface CatalogueQueries {
  providerFigures(providerIds: readonly string[]): Promise<Map<string, ProviderFigures>>;
  productFigures(productIds: readonly string[]): Promise<Map<string, ProductFigures>>;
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
