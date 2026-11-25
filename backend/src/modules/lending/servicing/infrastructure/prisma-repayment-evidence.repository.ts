import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  EvidenceRecord,
  RepaymentEvidenceRepository,
} from '../application/ports/repayment-evidence.repository.js';

@Injectable()
export class PrismaRepaymentEvidenceRepository implements RepaymentEvidenceRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(evidence: Omit<EvidenceRecord, 'id' | 'repaymentId' | 'uploadedAt'>): Promise<EvidenceRecord> {
    return this.prisma.db.repaymentEvidence.create({ data: evidence });
  }

  find(id: string): Promise<EvidenceRecord | null> {
    return this.prisma.db.repaymentEvidence.findUnique({ where: { id } });
  }

  async forRepayments(repaymentIds: readonly string[]): Promise<Map<string, EvidenceRecord>> {
    if (repaymentIds.length === 0) return new Map();
    const rows = await this.prisma.db.repaymentEvidence.findMany({
      where: { repaymentId: { in: [...repaymentIds] } },
    });
    return new Map(rows.flatMap((r) => (r.repaymentId ? [[r.repaymentId, r] as const] : [])));
  }

  async link(id: string, repaymentId: string): Promise<boolean> {
    const result = await this.prisma.db.repaymentEvidence.updateMany({
      where: { id, repaymentId: null },
      data: { repaymentId },
    });
    return result.count === 1;
  }

  unlinkedBefore(before: Date, limit: number): Promise<EvidenceRecord[]> {
    return this.prisma.db.repaymentEvidence.findMany({
      where: { repaymentId: null, uploadedAt: { lt: before } },
      orderBy: { uploadedAt: 'asc' },
      take: limit,
    });
  }

  async remove(id: string): Promise<void> {
    await this.prisma.db.repaymentEvidence.deleteMany({ where: { id, repaymentId: null } });
  }
}
