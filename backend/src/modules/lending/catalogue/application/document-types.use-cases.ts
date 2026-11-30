import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ConcurrencyError } from '#core/domain/errors/app-error.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import {
  assertWholeProvider,
  isConfined,
  providerScopeOf,
} from '#modules/lending/kernel/application/staff-scope.js';
import {
  DOCUMENT_TYPES,
  PRODUCTS,
  PROVIDERS,
  type DocumentTypeRepository,
  type ProductRepository,
  type ProviderRepository,
} from '../domain/catalogue.repositories.js';
import {
  DocumentType,
  type DocumentTypeChanges,
  type DocumentTypeDetails,
} from '../domain/document-type.entity.js';

export interface DocumentTypeListItem {
  type: DocumentType;
  providerName: string | null;
  approvedDocuments: number;
  /** Names of the products listing it (provider documents). */
  products: Array<{ name: string; status: string }>;
}

/**
 * Document types: what borrowers provide. A bank document is asked of every
 * borrower; a provider's document only by products that list it.
 */
@Injectable()
export class DocumentTypesUseCases {
  constructor(
    @Inject(DOCUMENT_TYPES) private readonly types: DocumentTypeRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
  ) {}

  async list(principal: Principal): Promise<DocumentTypeListItem[]> {
    const scope = providerScopeOf(principal);
    const [types, providers, products] = await Promise.all([
      this.types.list({ providerScope: scope }),
      this.providers.list(scope),
      this.products.list(scope ? { providerId: scope } : {}),
    ]);
    const names = new Map(providers.map((p) => [p.id, p.name]));
    const approved = await this.types.approvedDocumentCounts(types.map((t) => t.id));
    return types.map((type) => ({
      type,
      providerName: type.providerId ? (names.get(type.providerId) ?? null) : null,
      approvedDocuments: approved.get(type.id) ?? 0,
      products: products
        .filter((p) => p.definition().documentTypeIds.includes(type.id))
        .map((p) => ({ name: p.name, status: p.status })),
    }));
  }

  async find(id: string): Promise<DocumentType> {
    const type = await this.types.findById(id);
    if (!type) throw new ApiError(404, 'Document type not found.');
    return type;
  }

  /** May this person change a type of this owner? */
  assertOwner(principal: Principal, scope: 'GLOBAL' | 'PRODUCT', providerId: string | null): void {
    if (scope === 'GLOBAL') {
      if (isConfined(principal)) {
        throw new ApiError(403, 'Bank documents are asked of every borrower, so only bank staff set them up.');
      }
      return;
    }
    assertWholeProvider(principal, providerId, 'Provider');
  }

  private async assertNameFree(name: string, providerId: string | null, exceptId?: string) {
    if (await this.types.nameTaken(name, providerId, exceptId)) {
      throw new ApiError(
        409,
        providerId
          ? 'This provider already has a document with that name.'
          : 'The bank already has a document with that name.',
        'name',
      );
    }
  }

  async draft(principal: Principal, details: DocumentTypeDetails): Promise<DocumentType> {
    this.assertOwner(principal, details.scope, details.providerId);
    const type = DocumentType.create(details, principal.userId);
    if (type.providerId && !(await this.providers.exists(type.providerId))) {
      throw new ApiError(400, 'Choose the provider this document belongs to.', 'providerId');
    }
    await this.assertNameFree(type.name, type.providerId);
    return type;
  }

  create(details: DocumentTypeDetails, actor: LendingActor): Promise<DocumentType> {
    return this.tx.run(async () => {
      const type = DocumentType.create(details, actor.id);
      await this.assertNameFree(type.name, type.providerId);
      return this.types.save(type);
    });
  }

  async applyChanges(
    type: DocumentType,
    version: number | undefined,
    changes: DocumentTypeChanges,
    actorId: string,
  ) {
    if (!type.assertVersion(version)) throw new ConcurrencyError('DocumentType', type.id, version ?? 0);
    type.update(changes, actorId);
    await this.assertNameFree(type.name, type.providerId, type.id);
    return type;
  }

  update(id: string, version: number | undefined, changes: DocumentTypeChanges, actor: LendingActor) {
    return this.tx.run(async () => {
      const type = await this.find(id);
      await this.applyChanges(type, version, changes, actor.id);
      return this.types.update(type);
    });
  }

  productsListing(id: string): Promise<number> {
    return this.products.countUsingDocumentType(id);
  }

  /** Options for the product designer: the providers' own types, and the bank's names. */
  async productFormOptions(providerIds: string[]) {
    const [own, bank] = await Promise.all([
      this.types.list({ scope: 'PRODUCT', providerIds }),
      this.types.list({ scope: 'GLOBAL' }),
    ]);
    return {
      documentTypes: own
        .filter((t) => t.providerId)
        .map((t) => ({
          id: t.id,
          providerId: t.providerId!,
          name: t.name,
          kind: t.kind,
          requiresExpiry: t.requiresExpiry,
          status: t.status,
        })),
      // With their amount limits, so the designer shows what a product of that size asks.
      bankDocuments: bank
        .filter((t) => t.status === 'ACTIVE')
        .map((t) => ({ name: t.name, askAboveAmount: t.askAboveAmount })),
    };
  }

  byIds(ids: readonly string[]) {
    return this.types.byIds(ids);
  }
}
