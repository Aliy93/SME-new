import { Module } from '@nestjs/common';
import { ADOPTION_STORE } from './application/ports/adoption-store.port.js';
import { SmeAdoption } from './application/sme-adoption.service.js';
import { PrismaAdoptionStore } from './infrastructure/prisma-adoption.store.js';

/**
 * One-off steps for a database that came from SME Lending (borrower phone
 * history, the document catalogue, staff accounts), run from the CLI.
 */
@Module({
  providers: [{ provide: ADOPTION_STORE, useClass: PrismaAdoptionStore }, SmeAdoption],
  exports: [SmeAdoption],
})
export class AdoptionModule {}
