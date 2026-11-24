import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  BorrowerRepository,
  CoreBankingProfileRecord,
} from '../application/ports/borrower.repository.js';
import type { BorrowerAccountRecord, BorrowerRecord, PhoneLinkSource } from '../domain/borrower.js';

const BORROWER_SELECT = {
  id: true,
  phoneNumber: true,
  fullName: true,
  status: true,
  isNpl: true,
  nplSince: true,
  mergedIntoId: true,
  firstSeenAt: true,
  lastSeenAt: true,
  createdAt: true,
} as const;

@Injectable()
export class PrismaBorrowerRepository implements BorrowerRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  findById(id: string): Promise<BorrowerRecord | null> {
    return this.db.borrower.findUnique({ where: { id }, select: BORROWER_SELECT });
  }

  findByPhone(phoneNumber: string): Promise<BorrowerRecord | null> {
    return this.db.borrower.findUnique({ where: { phoneNumber }, select: BORROWER_SELECT });
  }

  async findByHistoricPhone(phoneNumber: string): Promise<BorrowerRecord | null> {
    const known = await this.db.borrowerPhone.findUnique({
      where: { phoneNumber },
      select: { borrower: { select: BORROWER_SELECT } },
    });
    return known?.borrower ?? null;
  }

  create(phoneNumber: string, fullName: string | null): Promise<BorrowerRecord> {
    return this.db.borrower.create({ data: { phoneNumber, fullName }, select: BORROWER_SELECT });
  }

  touchLastSeen(id: string): Promise<BorrowerRecord> {
    return this.db.borrower.update({
      where: { id },
      data: { lastSeenAt: new Date() },
      select: BORROWER_SELECT,
    });
  }

  async setFullName(id: string, fullName: string): Promise<void> {
    await this.db.borrower.update({ where: { id }, data: { fullName } });
  }

  async setStatus(id: string, status: string): Promise<void> {
    await this.db.borrower.update({ where: { id }, data: { status } });
  }

  phoneEntry(phoneNumber: string) {
    return this.db.borrowerPhone.findUnique({
      where: { phoneNumber },
      select: { borrowerId: true, isCurrent: true },
    });
  }

  async phoneNumbers(borrowerId: string): Promise<string[]> {
    const rows = await this.db.borrowerPhone.findMany({
      where: { borrowerId },
      select: { phoneNumber: true },
    });
    return rows.map((r) => r.phoneNumber);
  }

  async makeCurrentPhone(borrowerId: string, phoneNumber: string, linkedBy: PhoneLinkSource | null) {
    await this.db.borrowerPhone.updateMany({ where: { borrowerId }, data: { isCurrent: false } });
    await this.db.borrowerPhone.upsert({
      where: { phoneNumber },
      create: { borrowerId, phoneNumber, isCurrent: true, linkedBy: linkedBy ?? 'REGISTRATION' },
      update: { borrowerId, isCurrent: true, ...(linkedBy ? { linkedBy } : {}) },
    });
  }

  async setPhoneNumber(borrowerId: string, phoneNumber: string): Promise<void> {
    await this.db.borrower.update({ where: { id: borrowerId }, data: { phoneNumber } });
  }

  accounts(borrowerId: string): Promise<BorrowerAccountRecord[]> {
    return this.db.borrowerAccount.findMany({
      where: { borrowerId },
      orderBy: { verifiedAt: 'desc' },
      select: { id: true, accountNumber: true, accountName: true, source: true, verifiedAt: true },
    });
  }

  async replaceAccounts(
    borrowerId: string,
    accounts: ReadonlyArray<{ accountNumber: string; accountName: string | null }>,
    source: 'CBS' | 'SIMULATED',
  ): Promise<void> {
    const numbers = accounts.map((a) => a.accountNumber);
    await this.db.borrowerAccount.deleteMany({
      where: { borrowerId, accountNumber: { notIn: numbers.length ? numbers : ['__none__'] } },
    });
    for (const a of accounts) {
      await this.db.borrowerAccount.upsert({
        where: { borrowerId_accountNumber: { borrowerId, accountNumber: a.accountNumber } },
        create: { borrowerId, accountNumber: a.accountNumber, accountName: a.accountName, source },
        update: { accountName: a.accountName, verifiedAt: new Date(), source },
      });
    }
  }

  async lastAccountVerification(borrowerId: string): Promise<Date | null> {
    const latest = await this.db.borrowerAccount.findFirst({
      where: { borrowerId },
      orderBy: { verifiedAt: 'desc' },
      select: { verifiedAt: true },
    });
    return latest?.verifiedAt ?? null;
  }

  async holdersOfAccounts(accountNumbers: readonly string[], includeSimulated = false): Promise<string[]> {
    if (accountNumbers.length === 0) return [];
    const rows = await this.db.borrowerAccount.findMany({
      where: {
        accountNumber: { in: [...accountNumbers] },
        ...(includeSimulated ? {} : { source: 'CBS' }),
      },
      select: { borrowerId: true },
      distinct: ['borrowerId'],
    });
    return rows.map((r) => r.borrowerId);
  }

  async matchedAccount(borrowerId: string, accountNumbers: readonly string[]): Promise<string | null> {
    const row = await this.db.borrowerAccount.findFirst({
      where: { borrowerId, accountNumber: { in: [...accountNumbers] }, source: 'CBS' },
      select: { accountNumber: true },
    });
    return row?.accountNumber ?? null;
  }

  async moveDependents(sourceId: string, targetId: string) {
    const data = { borrowerId: targetId };
    const where = { borrowerId: sourceId };
    const loans = await this.db.loan.updateMany({ where, data });
    const applications = await this.db.loanApplication.updateMany({ where, data });
    const intents = await this.db.paymentIntent.updateMany({ where, data });
    const acceptances = await this.db.termsAcceptance.updateMany({ where, data });
    return {
      loans: loans.count,
      applications: applications.count,
      intents: intents.count,
      acceptances: acceptances.count,
    };
  }

  async moveAccounts(sourceId: string, targetId: string): Promise<number> {
    const sourceAccounts = await this.db.borrowerAccount.findMany({ where: { borrowerId: sourceId } });
    const held = new Set(
      (
        await this.db.borrowerAccount.findMany({
          where: { borrowerId: targetId },
          select: { accountNumber: true },
        })
      ).map((a) => a.accountNumber),
    );
    let moved = 0;
    for (const account of sourceAccounts) {
      if (held.has(account.accountNumber)) {
        await this.db.borrowerAccount.delete({ where: { id: account.id } });
        continue;
      }
      await this.db.borrowerAccount.update({ where: { id: account.id }, data: { borrowerId: targetId } });
      moved += 1;
    }
    return moved;
  }

  async movePhones(sourceId: string, targetId: string): Promise<void> {
    await this.db.borrowerPhone.updateMany({
      where: { borrowerId: sourceId },
      data: { borrowerId: targetId, isCurrent: false },
    });
  }

  async updateAfterMerge(
    targetId: string,
    values: { isNpl: boolean; nplSince: Date | null; status: string; fullName: string | null; firstSeenAt: Date },
  ): Promise<void> {
    await this.db.borrower.update({ where: { id: targetId }, data: values });
  }

  async markMerged(sourceId: string, targetId: string): Promise<void> {
    await this.db.borrower.update({
      where: { id: sourceId },
      data: {
        status: 'MERGED',
        mergedIntoId: targetId,
        phoneNumber: `merged:${sourceId}`,
        isNpl: false,
        nplSince: null,
      },
    });
  }

  loanCount(borrowerId: string): Promise<number> {
    return this.db.loan.count({ where: { borrowerId } });
  }

  coreBankingProfile(borrowerId: string): Promise<CoreBankingProfileRecord | null> {
    return this.db.borrowerCoreBankingProfile.findUnique({
      where: { borrowerId },
      select: { values: true, accountCount: true, fetchedAt: true, attemptedAt: true, lastError: true },
    });
  }

  async saveCoreBankingProfile(
    borrowerId: string,
    values: { values?: string; accountCount?: number; fetchedAt?: Date; attemptedAt: Date; lastError: string | null },
  ): Promise<void> {
    await this.db.borrowerCoreBankingProfile.upsert({
      where: { borrowerId },
      create: {
        borrowerId,
        values: values.values ?? '{}',
        accountCount: values.accountCount ?? 0,
        fetchedAt: values.fetchedAt ?? null,
        attemptedAt: values.attemptedAt,
        lastError: values.lastError,
      },
      update: values,
    });
  }
}
