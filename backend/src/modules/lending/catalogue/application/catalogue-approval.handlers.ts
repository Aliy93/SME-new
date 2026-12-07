import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
  type ApprovalPresentation,
  type ApprovalPresentationInput,
} from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney, parseUserAmount, toCents, type Cents } from '#modules/lending/domain/money.js';
import type { AmountTier, ScoringParameterDefinition } from '#modules/lending/domain/scoring.js';
import { findField } from '#modules/lending/domain/scoring-fields.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import {
  asText,
  compareRows,
  displayContext,
  drifted,
  long,
  oneOff,
  same,
  text,
  type DisplayContext,
  type FieldSpec,
  type Values,
} from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import type { DocumentTypeChanges, DocumentTypeDetails } from '../domain/document-type.entity.js';
import type { ProductDefinition } from '../domain/product.entity.js';
import type { ProviderDetails } from '../domain/provider.entity.js';
import type { TaxRuleDetails } from '../domain/tax-rule.entity.js';
import {
  DOCUMENT_TYPE_FIELDS,
  kindLabel,
  parameterList,
  PRODUCT_STATUS_TEXT,
  productFields,
  PROVIDER_FIELDS,
  TAX_FIELDS,
  tiersTable,
} from './catalogue-presentation.js';
import { CatalogueQueriesFacade } from './catalogue-queries.facade.js';
import { DocumentTypesUseCases } from './document-types.use-cases.js';
import { EligibilityListsUseCases } from './eligibility-lists.use-cases.js';
import { ProductsUseCases } from './products.use-cases.js';
import { ProvidersUseCases } from './providers.use-cases.js';
import { ScoringUseCases } from './scoring.use-cases.js';
import { TaxesUseCases } from './taxes.use-cases.js';

export const CATALOGUE_ACTIONS = {
  providerCreate: 'lending.providers.create',
  providerUpdate: 'lending.providers.update',
  termsPublish: 'lending.providers.terms',
  productCreate: 'lending.products.create',
  productUpdate: 'lending.products.update',
  productStatus: 'lending.products.status',
  productTiers: 'lending.products.tiers',
  documentTypeCreate: 'lending.document-types.create',
  documentTypeUpdate: 'lending.document-types.update',
  scoringModel: 'lending.credit-scoring.model',
  taxCreate: 'lending.taxes.create',
  taxUpdate: 'lending.taxes.update',
} as const;

type WithId<T> = T & { id: string; version?: number };

/** A new provider, with the capital it starts with when given (requests made before carry none). */
type NewProvider = ProviderDetails & { initialCapital?: string | null; capitalReference?: string | null };

/** The provider's details apart, and its initial capital checked: an amount needs the bank's reference. */
function splitNewProvider(p: NewProvider): {
  details: ProviderDetails;
  capital: { amount: Cents; reference: string } | null;
} {
  const { initialCapital, capitalReference, ...details } = p;
  if (!initialCapital) return { details, capital: null };
  const amount = parseUserAmount(initialCapital);
  if (amount === null) throw new ApiError(400, 'Enter a positive amount with at most two decimals.', 'initialCapital');
  if (!capitalReference) throw new ApiError(400, 'Enter the bank reference of the capital transfer.', 'capitalReference');
  return { details, capital: { amount, reference: capitalReference } };
}

const asValues = (value: object): Values => ({ ...value });

function presentation(
  partial: Partial<ApprovalPresentation> & Pick<ApprovalPresentation, 'sentence' | 'rows'>,
): ApprovalPresentation {
  return {
    impact: [],
    comparedWith: partial.rows.some((r) => r.before !== null) ? 'NOW' : null,
    drifted: false,
    subject: null,
    reason: null,
    ...partial,
  };
}

/**
 * The before side of an update: the record as it is now while pending, as it
 * was when requested once decided; and whether it moved in between.
 */
function compare(
  specs: readonly FieldSpec[],
  request: ApprovalPresentationInput,
  current: Values | null,
  after: Values,
  ctx: DisplayContext,
): Pick<ApprovalPresentation, 'rows' | 'comparedWith' | 'drifted'> {
  const pending = request.status === 'PENDING';
  const before = pending && current ? current : request.before;
  return {
    rows: compareRows(specs, before, after, ctx),
    comparedWith: before ? (pending ? 'NOW' : 'AT_REQUEST') : null,
    drifted: pending && Boolean(current) && drifted(specs, request.before, current, ctx),
  };
}

/**
 * Maker–checker for the catalogue. Every change that alters what borrowers are
 * charged or may borrow waits for a second person; there is no direct path.
 * Payloads are validated when requested (so the maker sees mistakes at once)
 * and again when applied, because the world may have moved on.
 */
@Injectable()
export class CatalogueApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly providers: ProvidersUseCases,
    private readonly products: ProductsUseCases,
    private readonly documentTypes: DocumentTypesUseCases,
    private readonly taxes: TaxesUseCases,
    private readonly scoring: ScoringUseCases,
    private readonly lists: EligibilityListsUseCases,
    private readonly lookups: CatalogueQueriesFacade,
    private readonly settings: LendingSettings,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
  ) {}

  private async ctx(): Promise<DisplayContext> {
    return displayContext(await this.settings.currency());
  }

  private register<T>(handler: ApprovalHandler<T>): void {
    this.gate.register(handler as unknown as ApprovalHandler);
  }

  onModuleInit(): void {
    this.registerProviders();
    this.registerProducts();
    this.registerDocumentTypes();
    this.registerTaxes();
    this.registerScoring();
  }

  // ── Providers ─────────────────────────────────────────────────────────────

  private registerProviders(): void {
    const checkers = lendingCheckers('providers');

    this.register<NewProvider>({
      action: CATALOGUE_ACTIONS.providerCreate,
      resourceType: 'LoanProvider',
      checkerPermissions: checkers,
      mandatory: true,
      scope: () => Promise.resolve({ providerId: null }),
      describe: async (p, maker) => {
        const { details, capital } = splitNewProvider(p);
        const draft = await this.providers.draft(maker, details);
        return {
          resourceId: null,
          summary: `Create provider ${draft.name}${capital ? ` with ${p.initialCapital} capital` : ''}`,
          before: null,
          after: {
            ...asValues(draft.details()),
            ...(capital ? { initialCapital: p.initialCapital, capitalReference: capital.reference } : {}),
          },
        };
      },
      execute: async (p, maker, context) => {
        const { details, capital } = splitNewProvider(p);
        const created = await this.providers.createFunded(details, capital, applyingActor(maker, context));
        return created.id;
      },
      present: async (p) => {
        const ctx = await this.ctx();
        const { details, capital } = splitNewProvider(p);
        return presentation({
          sentence: `Approving will create provider “${p.name}”${capital ? ' and post its initial capital' : ''}.`,
          rows: [
            ...compareRows(PROVIDER_FIELDS, null, asValues(details), ctx),
            ...(capital
              ? [
                  oneOff('Initial capital', text(formatMoney(capital.amount, ctx.currency))),
                  oneOff('Capital transfer reference', text(capital.reference, { mono: true })),
                ]
              : []),
          ],
          impact: capital
            ? [
                'Creates the provider with its own chart of accounts.',
                `Posts ${formatMoney(capital.amount, ctx.currency)} of capital to its fund (Cash and Capital) in the same step. Check the transfer in core banking first.`,
                'It can lend once it has an active product.',
              ]
            : [
                'Creates the provider with its own chart of accounts.',
                'It cannot lend until it is funded (Accounting → Capital) and has an active product.',
              ],
          comparedWith: null,
          subject: { label: 'Provider', name: p.name, href: null },
        });
      },
    });

    this.register<WithId<ProviderDetails>>({
      action: CATALOGUE_ACTIONS.providerUpdate,
      resourceType: 'LoanProvider',
      checkerPermissions: checkers,
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.id }),
      describe: async ({ id, version, ...p }, maker) => {
        assertWholeProvider(maker, id, 'Provider');
        const provider = await this.providers.find(id);
        const before = asValues(provider.details());
        await this.providers.applyChanges(provider, version, p, maker.userId);
        return {
          resourceId: id,
          summary: `Update provider ${String(before.name)}`,
          before,
          after: asValues(provider.details()),
        };
      },
      execute: async ({ id, version, ...p }, maker, context) => {
        await this.providers.update(id, version, p, applyingActor(maker, context));
        return id;
      },
      present: async ({ id, version: _v, ...p }, request) => {
        const ctx = await this.ctx();
        const provider = await this.providers.find(id).catch(() => null);
        const current = provider ? asValues(provider.details()) : null;
        const compared = compare(PROVIDER_FIELDS, request, current, asValues(p), ctx);
        const before = (request.status === 'PENDING' ? current : request.before) ?? null;
        const impact = ['Applies as soon as it is approved.'];
        if (before && before.collectionAccountNo !== p.collectionAccountNo) {
          impact.push('Wallet repayments started after approval are collected into the new collection account.');
        }
        if (before?.status !== 'INACTIVE' && p.status === 'INACTIVE') {
          const active = await this.providers.activeProductCount(id);
          impact.push(`Its ${active} active product(s) stop taking applications. Open loans are not affected.`);
        }
        const name = provider?.name ?? p.name;
        return presentation({
          sentence: `Approving will update provider “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Provider', name, href: consolePages.provider(id) },
        });
      },
    });

    this.register<{ providerId: string; content: string }>({
      action: CATALOGUE_ACTIONS.termsPublish,
      resourceType: 'LoanProvider',
      checkerPermissions: checkers,
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.providerId }),
      describe: async (p, maker) => {
        assertWholeProvider(maker, p.providerId, 'Provider');
        const provider = await this.providers.find(p.providerId);
        const content = p.content.trim();
        if (content.length < 20) throw new ApiError(400, 'Terms must be at least a sentence long.', 'content');
        return {
          resourceId: p.providerId,
          summary: `Publish new terms & conditions for ${provider.name}`,
          before: null,
          after: { providerId: p.providerId, content },
        };
      },
      execute: async (p, maker, context) => {
        const published = await this.providers.publishTerms(p.providerId, p.content.trim(), applyingActor(maker, context));
        return published.id;
      },
      present: async (p, request) => {
        const pending = request.status === 'PENDING';
        const active = await this.providers.activeTerms(p.providerId);
        const name = (await this.directory.providerName(p.providerId)) ?? 'Unknown provider';
        const before = pending ? long(active?.content ?? '', 'None published') : null;
        const after = long(p.content, 'None published');
        return presentation({
          sentence: `Approving will publish new terms & conditions for “${name}”.`,
          rows: [{ label: 'Terms & conditions', before, after, changed: !before || !same(before, after) }],
          comparedWith: pending ? 'NOW' : null,
          impact: [
            ...(pending
              ? [`Becomes version ${(active?.version ?? 0) + 1}; the current version stops being offered.`]
              : []),
            'Borrowers must accept the new version on their next application. Loans already taken keep the version accepted then.',
          ],
          subject: { label: 'Provider', name, href: consolePages.provider(p.providerId) },
        });
      },
    });
  }

  // ── Products ──────────────────────────────────────────────────────────────

  private async productSpecs(includeProvider: boolean): Promise<FieldSpec[]> {
    const [lists, providers, docTypes] = await Promise.all([
      this.lists.labels(),
      this.directory.providerNames(),
      this.lookups.productDocumentTypeLabels(),
    ]);
    return productFields(lists, providers, docTypes, includeProvider);
  }

  private productScope(principal: Principal, providerId: string) {
    assertWholeProvider(principal, providerId, 'Provider');
    return Promise.resolve({ providerId });
  }

  private registerProducts(): void {
    const checkers = lendingCheckers('products');

    this.register<ProductDefinition>({
      action: CATALOGUE_ACTIONS.productCreate,
      resourceType: 'LoanProduct',
      checkerPermissions: checkers,
      mandatory: true,
      scope: (p, maker) => this.productScope(maker, p.providerId),
      describe: async (p, maker) => {
        const draft = await this.products.draft(maker, p);
        return { resourceId: null, summary: `Create product ${draft.name}`, before: null, after: asValues(draft.definition()) };
      },
      execute: async (p, maker, context) => (await this.products.create(p, applyingActor(maker, context))).id,
      present: async (p) =>
        presentation({
          sentence: `Approving will create product “${p.name}”.`,
          rows: compareRows(await this.productSpecs(true), null, asValues(p), await this.ctx()),
          comparedWith: null,
          impact: [
            'Created as a draft. Borrowers cannot apply until it is activated, which is a separate approval. (New products are now saved as drafts without this step; this request was made before.)',
          ],
          subject: { label: 'Product', name: p.name, href: null },
        }),
    });

    this.register<WithId<ProductDefinition>>({
      action: CATALOGUE_ACTIONS.productUpdate,
      resourceType: 'LoanProduct',
      checkerPermissions: checkers,
      mandatory: true,
      scope: (p, maker) => this.productScope(maker, p.providerId),
      describe: async ({ id, version, ...p }, maker) => {
        const product = await this.products.find(id);
        assertWholeProvider(maker, product.providerId, 'Product');
        const before = asValues(product.definition());
        await this.products.applyChanges(product, version, p, maker.userId);
        return { resourceId: id, summary: `Update product ${product.name}`, before, after: asValues(product.definition()) };
      },
      execute: async ({ id, version, ...p }, maker, context) => {
        await this.products.update(id, version, p, applyingActor(maker, context));
        return id;
      },
      present: async ({ id, version: _v, ...p }, request) => {
        const ctx = await this.ctx();
        const product = await this.products.find(id).catch(() => null);
        const current = product ? asValues(product.definition()) : null;
        const compared = compare(await this.productSpecs(false), request, current, asValues(p), ctx);
        const before = (request.status === 'PENDING' ? current : request.before) ?? null;
        const impact = ['Applies to loans taken after approval. Loans already issued keep the terms they were given.'];
        const figures = await this.products.figures(id);
        if (figures.openLoanCount) {
          impact.push(`${figures.openLoanCount.toLocaleString('en-US')} open loan(s) on this product are unaffected.`);
        }
        if (before && (before.eligibilityListId ?? null) !== (p.eligibilityListId ?? null)) {
          impact.push('Who can see and apply for the product changes the moment this is approved.');
        }
        const listedBefore = Array.isArray(before?.documentTypeIds) ? (before.documentTypeIds as string[]) : [];
        if (p.documentTypeIds.some((docId) => !listedBefore.includes(docId))) {
          impact.push(
            'Borrowers must have the newly listed documents approved before their next application for this product.',
          );
        }
        const name = product?.name ?? p.name;
        return presentation({
          sentence: `Approving will update product “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Product', name, href: consolePages.product(id) },
        });
      },
    });

    this.register<{ id: string; status: 'ACTIVE' | 'INACTIVE' }>({
      action: CATALOGUE_ACTIONS.productStatus,
      resourceType: 'LoanProduct',
      checkerPermissions: checkers,
      mandatory: true,
      scope: async (p, maker) => this.productScope(maker, (await this.products.find(p.id)).providerId),
      describe: async (p, maker) => {
        const product = await this.products.find(p.id);
        assertWholeProvider(maker, product.providerId, 'Product');
        await this.products.checkStatus(p.id, p.status);
        // A draft was shaped without a checker: its activation carries the whole product.
        const launch = p.status === 'ACTIVE' && product.status === 'DRAFT';
        return {
          resourceId: p.id,
          summary: `${p.status === 'ACTIVE' ? 'Activate' : 'Deactivate'} product ${product.name}`,
          before: { status: product.status },
          after: {
            status: p.status,
            ...(launch ? { definition: asValues(product.definition()), tiers: product.tiers.map((t) => ({ ...t })) } : {}),
          },
        };
      },
      execute: async (p, maker, context) => {
        await this.products.setStatus(p.id, p.status, applyingActor(maker, context));
        return p.id;
      },
      present: async (p, request) => {
        const ctx = await this.ctx();
        const product = await this.products.find(p.id).catch(() => null);
        const spec: FieldSpec[] = [
          { label: 'Status', show: (r) => text(PRODUCT_STATUS_TEXT[String(r.status)] ?? r.status) },
        ];
        const compared = compare(spec, request, product ? { status: product.status } : null, { status: p.status }, ctx);
        // The first activation of a draft: nobody has checked the product yet, so all of it is shown.
        const launch = p.status === 'ACTIVE' && request.before?.status === 'DRAFT';
        const pending = request.status === 'PENDING';
        const asRequested = (request.after ?? {}) as { definition?: Values; tiers?: unknown };
        const definition = pending && product ? asValues(product.definition()) : (asRequested.definition ?? null);
        const tiers = pending && product ? [...product.tiers] : asRequested.tiers;
        if (launch && definition) {
          compared.rows = [
            ...compared.rows,
            ...compareRows(await this.productSpecs(true), null, definition, ctx),
            ...(definition.requiresScoring ? [oneOff('Amount tiers', tiersTable(tiers, ctx))] : []),
          ];
        }
        const impact =
          p.status === 'ACTIVE'
            ? [
                ...(launch
                  ? [
                      'The product was set up as a draft without a checker: this is the approval of its pricing, rules and tiers as shown here. Changes to it after activation need approval again.',
                    ]
                  : []),
                'Borrowers who qualify can see and apply for the product as soon as this is approved.',
                'Refused if the product uses credit scoring but has no amount tiers, or its provider has no scoring model: when asked, and again when approved.',
              ]
            : ['No new applications are accepted. Open loans and their repayments continue as normal.'];
        if (p.status !== 'ACTIVE') {
          const { waitingApplications } = await this.products.figures(p.id);
          if (waitingApplications) {
            impact.push(
              `${waitingApplications} open application(s) stay: those with a loan officer can still be decided; those waiting for documents close when they are approved.`,
            );
          }
        }
        const name = product?.name ?? 'the product';
        return presentation({
          sentence: `Approving will ${p.status === 'ACTIVE' ? 'activate' : 'deactivate'} product “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Product', name, href: consolePages.product(p.id) },
        });
      },
    });

    this.register<{ id: string; tiers: AmountTier[] }>({
      action: CATALOGUE_ACTIONS.productTiers,
      resourceType: 'LoanProduct',
      checkerPermissions: checkers,
      mandatory: true,
      scope: async (p, maker) => this.productScope(maker, (await this.products.find(p.id)).providerId),
      describe: async (p, maker) => {
        const product = await this.products.find(p.id);
        assertWholeProvider(maker, product.providerId, 'Product');
        const before = { tiers: product.tiers.map((t) => ({ ...t })) };
        await this.products.checkTiers(p.id, p.tiers);
        return {
          resourceId: p.id,
          summary: `Replace loan amount tiers on ${product.name}`,
          before,
          after: { tiers: p.tiers },
        };
      },
      execute: async (p, maker, context) => {
        await this.products.replaceTiers(p.id, p.tiers, applyingActor(maker, context));
        return p.id;
      },
      present: async (p, request) => {
        const ctx = await this.ctx();
        const product = await this.products.find(p.id).catch(() => null);
        const spec: FieldSpec[] = [{ label: 'Amount tiers', show: (r, c) => tiersTable(r.tiers, c) }];
        const compared = compare(spec, request, product ? { tiers: [...product.tiers] } : null, { tiers: p.tiers }, ctx);
        const impact = [
          'Changes the most each borrower can borrow, by credit score, from the moment it is approved. Open loans are not affected.',
        ];
        if (product) {
          const max = toCents(product.definition().maxAmount);
          impact.push(`The product maximum is ${formatMoney(max, ctx.currency)}; no tier can offer more.`);
          if (!product.requiresScoring) {
            impact.push(
              'This product does not use credit scoring at the moment, so the tiers have no effect until it does.',
            );
          }
        }
        const name = product?.name ?? 'the product';
        return presentation({
          sentence: `Approving will replace the amount tiers of product “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Product', name, href: consolePages.product(p.id) },
        });
      },
    });
  }

  // ── Document types ────────────────────────────────────────────────────────

  private registerDocumentTypes(): void {
    const checkers = lendingCheckers('document-types');

    this.register<DocumentTypeDetails>({
      action: CATALOGUE_ACTIONS.documentTypeCreate,
      resourceType: 'DocumentType',
      checkerPermissions: checkers,
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.scope === 'GLOBAL' ? null : p.providerId }),
      describe: async (p, maker) => {
        const draft = await this.documentTypes.draft(maker, p);
        return {
          resourceId: null,
          summary: `Create ${draft.scope === 'GLOBAL' ? 'bank' : 'provider'} document type ${draft.name}`,
          before: null,
          after: asValues(draft.details()),
        };
      },
      execute: async (p, maker, context) => (await this.documentTypes.create(p, applyingActor(maker, context))).id,
      present: async (p) => {
        const ctx = await this.ctx();
        const providerName = await this.directory.providerName(p.providerId);
        const rows = [
          oneOff(
            'Belongs to',
            text(
              p.scope === 'GLOBAL'
                ? 'The bank — asked of every borrower'
                : `${providerName ?? 'A provider'} — asked for by products that list it`,
            ),
          ),
          oneOff('Borrower provides', text(kindLabel(p.kind))),
          ...compareRows(DOCUMENT_TYPE_FIELDS, null, asValues(p), ctx),
        ];
        let impact: string[];
        if (p.scope !== 'GLOBAL') {
          impact = [
            `Nobody is asked for it until one of ${providerName ?? 'the provider'}'s products lists it, which is a product change needing its own approval.`,
            "Reviewed by the provider's own staff.",
          ];
        } else if (p.status === 'INACTIVE') {
          impact = ['Created inactive: nobody is asked for it until it is activated.'];
        } else {
          const borrowers = await this.lookups.activeBorrowerCount();
          impact = [
            `All ${borrowers.toLocaleString('en-US')} active borrower(s) must provide it and have it approved by bank staff before their next application, for every product.`,
            'Loans already running are not affected.',
          ];
        }
        return presentation({
          sentence: `Approving will create ${p.scope === 'GLOBAL' ? 'bank' : 'provider'} document type “${p.name}”.`,
          rows,
          comparedWith: null,
          impact,
          subject: { label: 'Document type', name: p.name, href: consolePages.documentTypes },
        });
      },
    });

    this.register<WithId<DocumentTypeChanges>>({
      action: CATALOGUE_ACTIONS.documentTypeUpdate,
      resourceType: 'DocumentType',
      checkerPermissions: checkers,
      mandatory: true,
      scope: async (p) => ({ providerId: (await this.documentTypes.find(p.id)).providerId }),
      describe: async ({ id, version, ...changes }, maker) => {
        const type = await this.documentTypes.find(id);
        this.documentTypes.assertOwner(maker, type.scope, type.providerId);
        const before = asValues(type.changes());
        await this.documentTypes.applyChanges(type, version, changes, maker.userId);
        return { resourceId: id, summary: `Update document type ${String(before.name)}`, before, after: asValues(type.changes()) };
      },
      execute: async ({ id, version, ...changes }, maker, context) => {
        await this.documentTypes.update(id, version, changes, applyingActor(maker, context));
        return id;
      },
      present: async ({ id, version: _v, ...p }, request) => {
        const type = await this.documentTypes.find(id).catch(() => null);
        const current = type ? asValues(type.changes()) : null;
        const compared = compare(DOCUMENT_TYPE_FIELDS, request, current, asValues(p), await this.ctx());
        const before = (request.status === 'PENDING' ? current : request.before) ?? null;
        const impact: string[] = [];
        if (before?.status === 'ACTIVE' && p.status === 'INACTIVE') {
          impact.push('It stops being asked for. Documents already approved stay on file.');
          const listing = await this.documentTypes.productsListing(id);
          if (listing) {
            impact.push(
              `${listing} product(s) list it. They stop asking for it, and must untick it before their next change.`,
            );
          }
        }
        if (before?.status === 'INACTIVE' && p.status === 'ACTIVE') {
          impact.push(
            type?.scope === 'GLOBAL'
              ? 'Every borrower must provide it before their next application.'
              : 'Products that list it ask for it again.',
          );
        }
        if (before && !before.requiresExpiry && p.requiresExpiry) {
          impact.push('New uploads must give an expiry date. Documents already approved without one stay valid.');
        }
        if (!impact.length) impact.push('Applies as soon as it is approved.');
        const name = type?.name ?? p.name;
        return presentation({
          sentence: `Approving will update document type “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Document type', name, href: consolePages.documentTypes },
        });
      },
    });
  }

  // ── Taxes ─────────────────────────────────────────────────────────────────

  private registerTaxes(): void {
    const checkers = lendingCheckers('taxes');
    const impact = [
      'Applies to loans taken after approval, on every provider. Existing loans keep the tax they were given.',
    ];

    this.register<TaxRuleDetails>({
      action: CATALOGUE_ACTIONS.taxCreate,
      resourceType: 'TaxRule',
      checkerPermissions: checkers,
      mandatory: true,
      scope: () => Promise.resolve({ providerId: null }),
      describe: async (p, maker) => {
        const draft = await this.taxes.draft(maker, p);
        return { resourceId: null, summary: `Create tax rule ${draft.name}`, before: null, after: asValues(draft.details()) };
      },
      execute: async (p, maker, context) => (await this.taxes.create(p, applyingActor(maker, context))).id,
      present: async (p) =>
        presentation({
          sentence: `Approving will create tax “${p.name}”.`,
          rows: compareRows(TAX_FIELDS, null, asValues(p), await this.ctx()),
          comparedWith: null,
          impact: [
            'Charged on loans taken after approval, on every provider. Existing loans keep the tax they were given.',
          ],
          subject: { label: 'Tax', name: p.name, href: consolePages.taxes },
        }),
    });

    this.register<WithId<TaxRuleDetails>>({
      action: CATALOGUE_ACTIONS.taxUpdate,
      resourceType: 'TaxRule',
      checkerPermissions: checkers,
      mandatory: true,
      scope: () => Promise.resolve({ providerId: null }),
      describe: async ({ id, version, ...p }, maker) => {
        this.taxes.assertPlatformStaff(maker);
        const tax = await this.taxes.find(id);
        const before = asValues(tax.details());
        await this.taxes.applyChanges(tax, version, p, maker.userId);
        return { resourceId: id, summary: `Update tax rule ${String(before.name)}`, before, after: asValues(tax.details()) };
      },
      execute: async ({ id, version, ...p }, maker, context) => {
        await this.taxes.update(id, version, p, applyingActor(maker, context));
        return id;
      },
      present: async ({ id, version: _v, ...p }, request) => {
        const tax = await this.taxes.find(id).catch(() => null);
        const compared = compare(TAX_FIELDS, request, tax ? asValues(tax.details()) : null, asValues(p), await this.ctx());
        const name = tax?.name ?? p.name;
        return presentation({
          sentence: `Approving will update tax “${name}”.`,
          ...compared,
          impact,
          subject: { label: 'Tax', name, href: consolePages.taxes },
        });
      },
    });
  }

  // ── Scoring model ─────────────────────────────────────────────────────────

  private registerScoring(): void {
    this.register<{ providerId: string; parameters: ScoringParameterDefinition[] }>({
      action: CATALOGUE_ACTIONS.scoringModel,
      resourceType: 'ScoringModel',
      checkerPermissions: lendingCheckers('credit-scoring'),
      mandatory: true,
      scope: (p) => Promise.resolve({ providerId: p.providerId }),
      describe: async (p, maker) => {
        const name = await this.scoring.assertProvider(maker, p.providerId);
        const parameters = await this.scoring.prepareModel(p.providerId, p.parameters);
        const stored = await this.scoring.storedModel(p.providerId);
        return {
          resourceId: p.providerId,
          summary: `Replace the scoring model for ${name}`,
          before: {
            parameters: stored.map((s) => ({
              field: s.rules[0]?.field ?? s.name,
              name: s.name,
              weight: s.weight,
              rules: s.rules,
            })),
          },
          after: { parameters },
        };
      },
      execute: async (p) => {
        await this.scoring.replaceModel(p.providerId, p.parameters);
        return p.providerId;
      },
      present: async (p, request) => {
        const pending = request.status === 'PENDING';
        const catalogue = await this.scoring.fieldCatalogue(p.providerId);
        const stored: Values[] = pending
          ? (await this.scoring.storedModel(p.providerId)).map((s) => ({
              field: s.rules[0]?.field ?? s.name,
              name: s.name,
              weight: s.weight,
              rules: s.rules,
            }))
          : ((request.before?.parameters as Values[] | undefined) ?? []);
        const proposed = p.parameters as unknown as Values[];
        const key = (v: Values) =>
          asText(v.field ?? v.name)
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
        const keys = [...new Set([...proposed.map(key), ...stored.map(key)])];
        const rows = keys.map((k) => {
          const b = stored.find((v) => key(v) === k);
          const a = proposed.find((v) => key(v) === k);
          const field = findField(catalogue, asText((a ?? b)?.field));
          const before = parameterList(b, field);
          const after = a ? parameterList(a, field) : text('', { empty: 'Removed' });
          return {
            label: field?.label ?? (asText((a ?? b)?.name) || k),
            before,
            after,
            changed: !same(before, after),
          };
        });
        const total = (list: Values[]) => list.reduce((sum, v) => sum + Number(v.weight || 0), 0);
        const products = await this.scoring.productsUsingScoring(p.providerId);
        const name = (await this.directory.providerName(p.providerId)) ?? 'Unknown provider';
        return presentation({
          sentence: `Approving will replace the scoring model of “${name}”.`,
          rows,
          comparedWith: pending ? 'NOW' : 'AT_REQUEST',
          impact: [
            `Every borrower of this provider is scored with the new model from their next eligibility check — ${products} product(s) use scoring.`,
            `Highest possible score: ${total(stored)} ${pending ? 'now' : 'before'}, ${total(proposed)} with this model. Check the amount tiers cover the new range.`,
          ],
          subject: { label: 'Scoring model', name, href: consolePages.creditScoring(p.providerId) },
        });
      },
    });
  }
}
