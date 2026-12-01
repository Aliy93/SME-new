import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * The catalogue → NestJS /lending/providers, /products, /taxes, /document-types,
 * /eligibility-lists and /credit-scoring. Changes to money and pricing come
 * back 202 with an approval ticket (maker–checker).
 */

export const listProviders = staffRoute('GET /lending/providers', lp('providers', 'read'));
export const getProvider = staffRoute('GET /lending/providers/{id}', lp('providers', 'read'));
export const createProvider = staffRoute('POST /lending/providers', lp('providers', 'create'));
export const updateProvider = staffRoute(
  'PATCH /lending/providers/{id}',
  lp('providers', 'update'),
);
export const publishProviderTerms = staffRoute(
  'POST /lending/providers/{id}/terms',
  lp('providers', 'update'),
);
export const listProducts = staffRoute('GET /lending/products', lp('products', 'read'));
export const productFormOptions = staffRoute(
  'GET /lending/products/form-options',
  lp('products', 'read'),
  { query: ['providerId'] },
);
export const getProduct = staffRoute('GET /lending/products/{id}', lp('products', 'read'));
export const quoteProduct = staffRoute('POST /lending/products/{id}/quote', lp('products', 'read'));
export const createProduct = staffRoute('POST /lending/products', lp('products', 'create'));
export const updateProduct = staffRoute('PATCH /lending/products/{id}', lp('products', 'update'));
export const setProductStatus = staffRoute(
  'POST /lending/products/{id}/status',
  lp('products', 'update'),
);
export const replaceProductTiers = staffRoute(
  'PUT /lending/products/{id}/tiers',
  lp('products', 'update'),
);
export const listEligibilityLists = staffRoute(
  'GET /lending/eligibility-lists',
  lp('products', 'read'),
  { query: ['providerId'] },
);
export const eligibilityListTemplate = staffFileRoute(
  'GET /lending/eligibility-lists/template',
  lp('products', 'read'),
);
export const createEligibilityList = staffRoute(
  'POST /lending/eligibility-lists',
  lp('products', 'create'),
  { timeoutMs: 120_000 },
);
export const importEligibilityList = staffRoute(
  'POST /lending/eligibility-lists/{id}/import',
  lp('products', 'update'),
  { timeoutMs: 120_000 },
);
export const exportEligibilityList = staffFileRoute(
  'GET /lending/eligibility-lists/{id}/export',
  lp('products', 'read'),
  { query: ['format'] },
);
export const deleteEligibilityList = staffRoute(
  'DELETE /lending/eligibility-lists/{id}',
  lp('products', 'delete'),
);
export const listTaxes = staffRoute('GET /lending/taxes', lp('taxes', 'read'));
export const createTax = staffRoute('POST /lending/taxes', lp('taxes', 'create'));
export const updateTax = staffRoute('PATCH /lending/taxes/{id}', lp('taxes', 'update'));
export const listDocumentTypes = staffRoute(
  'GET /lending/document-types',
  lp('document-types', 'read'),
);
export const createDocumentType = staffRoute(
  'POST /lending/document-types',
  lp('document-types', 'create'),
);
export const updateDocumentType = staffRoute(
  'PATCH /lending/document-types/{id}',
  lp('document-types', 'update'),
);
export const getScoringModel = staffRoute(
  'GET /lending/credit-scoring/{providerId}',
  lp('credit-scoring', 'read'),
);
export const saveScoringModel = staffRoute(
  'POST /lending/credit-scoring/{providerId}/model',
  lp('credit-scoring', 'update'),
);
export const createDataSet = staffRoute(
  'POST /lending/credit-scoring/{providerId}/data-sets',
  lp('credit-scoring', 'create'),
);
/** Reads a sample file's columns to start a data set from; nothing is stored. */
export const sampleDataSetColumns = staffRoute(
  'POST /lending/credit-scoring/{providerId}/data-sets/sample',
  lp('credit-scoring', 'create'),
  { timeoutMs: 60_000 },
);
export const updateDataSet = staffRoute(
  'PATCH /lending/credit-scoring/data-sets/{id}',
  lp('credit-scoring', 'update'),
);
export const deleteDataSet = staffRoute(
  'DELETE /lending/credit-scoring/data-sets/{id}',
  lp('credit-scoring', 'delete'),
);
export const uploadDataSet = staffRoute(
  'POST /lending/credit-scoring/data-sets/{id}/uploads',
  lp('credit-scoring', 'create'),
  { timeoutMs: 120_000 },
);
