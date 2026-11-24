import { Inject, Injectable } from '@nestjs/common';
import { DOCUMENT_TYPES, type DocumentTypeRepository } from '../domain/catalogue.repositories.js';
import type { DocTypeLabel } from './catalogue-presentation.js';
import { CATALOGUE_QUERIES, type CatalogueQueries } from './ports/catalogue-queries.port.js';

/** Lookups the review screens need across catalogue records. */
@Injectable()
export class CatalogueQueriesFacade {
  constructor(
    @Inject(DOCUMENT_TYPES) private readonly types: DocumentTypeRepository,
    @Inject(CATALOGUE_QUERIES) private readonly queries: CatalogueQueries,
  ) {}

  async productDocumentTypeLabels(): Promise<Map<string, DocTypeLabel>> {
    const types = await this.types.list({ scope: 'PRODUCT' });
    return new Map(types.map((t) => [t.id, { name: t.name, kind: t.kind, status: t.status }]));
  }

  activeBorrowerCount(): Promise<number> {
    return this.queries.activeBorrowerCount();
  }
}
