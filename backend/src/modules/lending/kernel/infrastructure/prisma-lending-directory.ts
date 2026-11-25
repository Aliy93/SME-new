import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  LendingDirectory,
  LoanSubject,
} from '../application/ports/lending-directory.port.js';

@Injectable()
export class PrismaLendingDirectory implements LendingDirectory {
  constructor(private readonly prisma: PrismaService) {}

  async providerName(providerId: string | null | undefined): Promise<string | null> {
    if (!providerId) return null;
    const row = await this.prisma.db.loanProvider.findUnique({
      where: { id: providerId },
      select: { name: true },
    });
    return row?.name ?? null;
  }

  async providerNames(): Promise<Map<string, string>> {
    const rows = await this.prisma.db.loanProvider.findMany({ select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async loan(loanId: string | null | undefined): Promise<LoanSubject | null> {
    if (!loanId) return null;
    const loan = await this.prisma.db.loan.findUnique({
      where: { id: loanId },
      select: {
        id: true,
        loanNumber: true,
        providerId: true,
        borrowerId: true,
        borrower: { select: { fullName: true, phoneNumber: true } },
      },
    });
    return loan
      ? {
          id: loan.id,
          loanNumber: loan.loanNumber,
          providerId: loan.providerId,
          borrowerId: loan.borrowerId,
          borrowerName: loan.borrower.fullName ?? loan.borrower.phoneNumber,
          borrowerPhone: loan.borrower.phoneNumber,
        }
      : null;
  }

  async applicationProvider(applicationId: string): Promise<string | null> {
    const row = await this.prisma.db.loanApplication.findUnique({
      where: { id: applicationId },
      select: { providerId: true },
    });
    return row?.providerId ?? null;
  }

  async borrowerBranch(borrowerId: string): Promise<string | null> {
    const row = await this.prisma.db.borrower.findUnique({
      where: { id: borrowerId },
      select: { branchCode: true },
    });
    return row?.branchCode ?? null;
  }

  async borrower(borrowerId: string | null | undefined) {
    if (!borrowerId) return null;
    const row = await this.prisma.db.borrower.findUnique({
      where: { id: borrowerId },
      select: { id: true, fullName: true, phoneNumber: true },
    });
    return row ? { id: row.id, name: row.fullName ?? row.phoneNumber, phoneNumber: row.phoneNumber } : null;
  }
}
