import { Injectable } from '@nestjs/common';
import { isUniqueViolation } from '#core/infrastructure/prisma/prisma-errors.js';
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
  branchCode: true,
  branchSource: true,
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

  async setBranch(id: string, branchCode: string | null): Promise<void> {
    await this.db.borrower.update({
      where: { id },
      data: { branchCode, branchSource: branchCode ? 'STAFF' : null },
    });
  }

  async noteBankBranch(id: string, branchCode: string | null, askedAt: Date): Promise<boolean> {
    await this.db.borrower.update({ where: { id }, data: { branchAskedAt: askedAt } });
    if (!branchCode) return false;
    const changed = await this.db.borrower.updateMany({
      where: {
        id,
        AND: [
          { OR: [{ branchSource: null }, { branchSource: { not: 'STAFF' } }] },
          { OR: [{ branchCode: null }, { branchCode: { not: branchCode } }] },
        ],
      },
      data: { branchCode, branchSource: 'CBS' },
    });
    return changed.count > 0;
  }

  async bankBranches(): Promise<string[]> {
    const rows = await this.db.borrower.findMany({
      where: { branchCode: { not: null }, branchSource: 'CBS' },
      distinct: ['branchCode'],
      select: { branchCode: true },
    });
    return rows.flatMap((r) => r.branchCode ?? []);
  }

  async renameBankBranch(from: string, to: string): Promise<number> {
    const { count } = await this.db.borrower.updateMany({
      where: { branchCode: from, branchSource: 'CBS' },
      data: { branchCode: to },
    });
    return count;
  }

  async withoutBranch(limit: number): Promise<string[]> {
    const rows = await this.db.borrower.findMany({
      where: { branchCode: null, status: { not: 'MERGED' }, accounts: { some: {} } },
      orderBy: { branchAskedAt: 'asc' }, // never asked comes first
      select: { id: true },
      take: limit,
    });
    return rows.map((r) => r.id);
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
      orderBy: [{ verifiedAt: 'desc' }, { accountNumber: 'asc' }],
      select: {
        id: true,
        accountNumber: true,
        accountName: true,
        source: true,
        verifiedAt: true,
        chosenAt: true,
      },
    });
  }

  async chooseAccount(borrowerId: string, accountNumber: string, at: Date): Promise<boolean> {
    const chosen = await this.db.borrowerAccount.updateMany({
      where: { borrowerId, accountNumber },
      data: { chosenAt: at },
    });
    if (chosen.count === 0) return false;
    await this.db.borrowerAccount.updateMany({
      where: { borrowerId, accountNumber: { not: accountNumber }, chosenAt: { not: null } },
      data: { chosenAt: null },
    });
    return true;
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
      // The survivor's choice of account stands: a moved account is not chosen.
      await this.db.borrowerAccount.update({
        where: { id: account.id },
        data: { borrowerId: targetId, chosenAt: null },
      });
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
    values: Parameters<BorrowerRepository['updateAfterMerge']>[1],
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
      select: {
        values: true,
        accountCount: true,
        fetchedAt: true,
        attemptedAt: true,
        lastError: true,
        startedAt: true,
        basis: true,
      },
    });
  }

  async claimProfileFetch(borrowerId: string, now: Date, abandonedBefore: Date): Promise<boolean> {
    const free = { OR: [{ startedAt: null }, { startedAt: { lt: abandonedBefore } }] };
    const claim = () =>
      this.db.borrowerCoreBankingProfile.updateMany({ where: { borrowerId, ...free }, data: { startedAt: now } });
    if ((await claim()).count) return true;
    if (await this.db.borrowerCoreBankingProfile.findUnique({ where: { borrowerId }, select: { id: true } })) {
      return false;
    }
    try {
      await this.db.borrowerCoreBankingProfile.create({
        data: { borrowerId, values: '{}', attemptedAt: now, startedAt: now },
      });
      return true;
    } catch (error) {
      // Another instance created the row first: whoever it is, they claimed it.
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  async releaseProfileFetch(borrowerId: string): Promise<void> {
    await this.db.borrowerCoreBankingProfile.updateMany({ where: { borrowerId }, data: { startedAt: null } });
  }

  async saveCoreBankingProfile(
    borrowerId: string,
    values: {
      values?: string;
      accountCount?: number;
      fetchedAt?: Date | null;
      attemptedAt: Date;
      lastError: string | null;
      basis?: string | null;
    },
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
        basis: values.basis ?? null,
      },
      update: values,
    });
  }
}
