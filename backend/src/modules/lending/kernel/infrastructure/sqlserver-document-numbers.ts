import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  DocumentNumbers,
  DocumentSequence,
} from '../application/ports/document-numbers.port.js';

/**
 * References from native SQL Server SEQUENCE objects: `NEXT VALUE FOR` never
 * blocks, where a counter row would be a hot lock every loan, receipt and
 * journal queues behind. These are the existing SME sequences (created by the
 * baseline migration on a new database), so numbering carries on where it was.
 * An adopted SME database old enough to predate them gets them on first use,
 * as SME did.
 */
const SEQUENCES: Record<DocumentSequence, { name: string; prefix: string; width: number }> = {
  loan: { name: 'seq_loan_no', prefix: 'LN-', width: 6 },
  application: { name: 'seq_application_no', prefix: 'AP-', width: 6 },
  receipt: { name: 'seq_receipt_no', prefix: 'RC-', width: 7 },
  journal: { name: 'seq_journal_no', prefix: 'JE-', width: 8 },
};

@Injectable()
export class SqlServerDocumentNumbers implements DocumentNumbers {
  private ensured: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Creates any missing sequence, once per process (outside the caller's transaction). */
  private ensure(): Promise<void> {
    this.ensured ??= (async () => {
      for (const { name } of Object.values(SEQUENCES)) {
        // The name is a constant from the table above, never input.
        await this.prisma.client.$executeRawUnsafe(
          `IF OBJECT_ID(N'dbo.${name}', N'SO') IS NULL EXEC(N'CREATE SEQUENCE dbo.${name} AS BIGINT START WITH 1 INCREMENT BY 1 CACHE 20')`,
        );
      }
    })().catch((error: unknown) => {
      this.ensured = null;
      throw error;
    });
    return this.ensured;
  }

  async next(kind: DocumentSequence): Promise<string> {
    await this.ensure();
    const { name, prefix, width } = SEQUENCES[kind];
    // The name is a constant from the table above, never input.
    const rows = await this.prisma.db.$queryRawUnsafe<Array<{ v: bigint | number }>>(
      `SELECT NEXT VALUE FOR dbo.${name} AS v`,
    );
    const value = Number(rows[0]?.v ?? 0);
    if (!value) throw new Error(`Sequence ${name} returned no value.`);
    return `${prefix}${String(value).padStart(width, '0')}`;
  }
}
