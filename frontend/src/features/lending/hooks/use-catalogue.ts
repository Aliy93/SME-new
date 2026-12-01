'use client';

import { useLendingAction, useLendingData, type LendingQuery } from './lending-api';

/**
 * The catalogue (component → hook → /api/lending/providers, /taxes,
 * /document-types, /products, /eligibility-lists, /credit-scoring). Every
 * change to it resolves to an approval ticket: it takes effect once a checker
 * approves it.
 */

const seg = encodeURIComponent;
type WithReason<T> = T & { reason?: string };

// ── Providers ───────────────────────────────────────────────────────────────
export interface ProviderInput {
  code: string;
  name: string;
  colorHex: string;
  icon: string;
  displayOrder: number;
  nplThresholdDays: number;
  fundingAccountNo: string | null;
  collectionAccountNo: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  /** A new provider only: the capital posted to its fund once approved, with the transfer's reference. */
  initialCapital?: string;
  capitalReference?: string;
}

export const useProviders = () => useLendingData<'GET /lending/providers'>('/providers');
export const useProvider = (id: string) =>
  useLendingData<'GET /lending/providers/{id}'>(`/providers/${seg(id)}`);

export const useSaveProvider = () =>
  useLendingAction<
    'POST /lending/providers',
    WithReason<{ id?: string; version?: number; input: ProviderInput }>
  >(({ id, version, input, reason }) =>
    id
      ? { path: `/providers/${seg(id)}`, method: 'PATCH', body: { ...input, version }, reason }
      : { path: '/providers', body: input, reason },
  );

export const usePublishTerms = () =>
  useLendingAction<
    'POST /lending/providers/{id}/terms',
    WithReason<{ id: string; content: string }>
  >(({ id, content, reason }) => ({
    path: `/providers/${seg(id)}/terms`,
    body: { content },
    reason,
  }));

// ── Taxes ───────────────────────────────────────────────────────────────────
export interface TaxInput {
  name: string;
  ratePercent: string;
  appliesToFee: boolean;
  appliesToInterest: boolean;
  appliesToPenalty: boolean;
  status: 'ACTIVE' | 'INACTIVE';
}

export const useTaxes = () => useLendingData<'GET /lending/taxes'>('/taxes');

export const useSaveTax = () =>
  useLendingAction<
    'POST /lending/taxes',
    WithReason<{ id?: string; version?: number; input: TaxInput }>
  >(({ id, version, input, reason }) =>
    id
      ? { path: `/taxes/${seg(id)}`, method: 'PATCH', body: { ...input, version }, reason }
      : { path: '/taxes', body: input, reason },
  );

// ── Document types ──────────────────────────────────────────────────────────
export interface DocumentTypeInput {
  scope: 'GLOBAL' | 'PRODUCT';
  providerId: string | null;
  name: string;
  description: string;
  kind: 'FILE' | 'IMAGE' | 'PDF' | 'TEXT';
  requiresExpiry: boolean;
  /** Asked only by products lending more than this (decimal text); null: by every product. */
  askAboveAmount: string | null;
  sortOrder: number;
  status: 'ACTIVE' | 'INACTIVE';
}

export const useDocumentTypes = () =>
  useLendingData<'GET /lending/document-types'>('/document-types');

export const useSaveDocumentType = () =>
  useLendingAction<
    'POST /lending/document-types',
    WithReason<{ id?: string; version?: number; input: DocumentTypeInput }>
  >(({ id, version, input, reason }) => {
    if (!id) return { path: '/document-types', body: input, reason };
    // Who owns a type and what it holds are fixed once borrowers have given it.
    const { name, description, requiresExpiry, askAboveAmount, sortOrder, status } = input;
    return {
      path: `/document-types/${seg(id)}`,
      method: 'PATCH',
      body: { name, description, requiresExpiry, askAboveAmount, sortOrder, status, version },
      reason,
    };
  });

// ── Products ────────────────────────────────────────────────────────────────
export const useProducts = () => useLendingData<'GET /lending/products'>('/products');
export const useProduct = (id: string) =>
  useLendingData<'GET /lending/products/{id}'>(`/products/${seg(id)}`);
export const useProductFormOptions = (query: LendingQuery) =>
  useLendingData<'GET /lending/products/form-options'>('/products/form-options', query);

export const useSaveProduct = () =>
  useLendingAction<
    'POST /lending/products',
    WithReason<{ id?: string; version?: number; input: Record<string, unknown> }>
  >(({ id, version, input, reason }) =>
    id
      ? { path: `/products/${seg(id)}`, method: 'PATCH', body: { ...input, version }, reason }
      : { path: '/products', body: input, reason },
  );

export const useSetProductStatus = () =>
  useLendingAction<
    'POST /lending/products/{id}/status',
    WithReason<{ id: string; status: 'ACTIVE' | 'INACTIVE' }>
  >(({ id, status, reason }) => ({
    path: `/products/${seg(id)}/status`,
    body: { status },
    reason,
  }));

export const useReplaceProductTiers = () =>
  useLendingAction<
    'PUT /lending/products/{id}/tiers',
    WithReason<{
      id: string;
      tiers: Array<{ minScore: number; maxScore: number; maxAmount: string }>;
    }>
  >(({ id, tiers, reason }) => ({
    path: `/products/${seg(id)}/tiers`,
    method: 'PUT',
    body: { tiers },
    reason,
  }));

export const useQuoteProduct = () =>
  useLendingAction<'POST /lending/products/{id}/quote', { id: string; amount: string }>(
    ({ id, amount }) => ({ path: `/products/${seg(id)}/quote`, body: { amount } }),
    { invalidates: false },
  );

// ── Customer lists ──────────────────────────────────────────────────────────
export const useEligibilityLists = (providerId: string) =>
  useLendingData<'GET /lending/eligibility-lists'>(
    '/eligibility-lists',
    { providerId },
    {
      enabled: !!providerId,
    },
  );

export const useCreateEligibilityList = () =>
  useLendingAction<
    'POST /lending/eligibility-lists',
    {
      providerId: string;
      name: string;
      description?: string | null;
      file: { name: string; content: string };
    }
  >((body) => ({ path: '/eligibility-lists', body }));

export const useImportEligibilityList = () =>
  useLendingAction<
    'POST /lending/eligibility-lists/{id}/import',
    { id: string; mode: 'replace' | 'append'; file: { name: string; content: string } }
  >(({ id, ...body }) => ({ path: `/eligibility-lists/${seg(id)}/import`, body }));

export const useDeleteEligibilityList = () =>
  useLendingAction<'DELETE /lending/eligibility-lists/{id}', string>((id) => ({
    path: `/eligibility-lists/${seg(id)}`,
    method: 'DELETE',
  }));

// ── Credit scoring ──────────────────────────────────────────────────────────
export const useCreditScoring = (providerId: string) =>
  useLendingData<'GET /lending/credit-scoring/{providerId}'>(
    `/credit-scoring/${seg(providerId)}`,
    undefined,
    {
      enabled: !!providerId,
    },
  );

export const useSaveScoringModel = () =>
  useLendingAction<
    'POST /lending/credit-scoring/{providerId}/model',
    WithReason<{ providerId: string; parameters: unknown[] }>
  >(({ providerId, parameters, reason }) => ({
    path: `/credit-scoring/${seg(providerId)}/model`,
    body: { parameters },
    reason,
  }));

export const useCreateDataSet = () =>
  useLendingAction<
    'POST /lending/credit-scoring/{providerId}/data-sets',
    { providerId: string; name: string; columns: unknown[] }
  >(({ providerId, ...body }) => ({ path: `/credit-scoring/${seg(providerId)}/data-sets`, body }));

/** The columns of a sample file, to fill the data set form (nothing is stored). */
export const useSampleColumns = () =>
  useLendingAction<
    'POST /lending/credit-scoring/{providerId}/data-sets/sample',
    { providerId: string; file: { name: string; content: string } }
  >(
    ({ providerId, file }) => ({
      path: `/credit-scoring/${seg(providerId)}/data-sets/sample`,
      body: { file },
    }),
    { invalidates: false },
  );

export const useUpdateDataSet = () =>
  useLendingAction<
    'PATCH /lending/credit-scoring/data-sets/{id}',
    { id: string; version: number; name: string; columns: unknown[] }
  >(({ id, ...body }) => ({
    path: `/credit-scoring/data-sets/${seg(id)}`,
    method: 'PATCH',
    body,
  }));

export const useDeleteDataSet = () =>
  useLendingAction<'DELETE /lending/credit-scoring/data-sets/{id}', { id: string }>(({ id }) => ({
    path: `/credit-scoring/data-sets/${seg(id)}`,
    method: 'DELETE',
  }));

export const useUploadDataSet = () =>
  useLendingAction<
    'POST /lending/credit-scoring/data-sets/{id}/uploads',
    { id: string; file: { name: string; content: string } }
  >(({ id, file }) => ({ path: `/credit-scoring/data-sets/${seg(id)}/uploads`, body: { file } }));

export const usePreviewScore = () =>
  useLendingAction<
    'POST /lending/credit-scoring/{providerId}/preview',
    { providerId: string; phone: string; parameters?: unknown[] }
  >(({ providerId, ...body }) => ({ path: `/credit-scoring/${seg(providerId)}/preview`, body }), {
    invalidates: false,
  });
