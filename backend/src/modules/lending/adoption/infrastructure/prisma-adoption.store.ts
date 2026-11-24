import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  AdoptionStore,
  CatalogueType,
  LegacyStaff,
  LegacyUpload,
  StaffMove,
} from '../application/ports/adoption-store.port.js';

/** Columns that hold a staff member's id, per table. Constants, never input. */
const STAFF_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ['PendingChange', 'createdById'],
  ['PendingChange', 'decidedById'],
  ['BorrowerDocument', 'reviewedById'],
  ['LoanApplication', 'reviewedById'],
  ['EligibilityList', 'createdById'],
  ['EligibilityList', 'updatedById'],
  ['DataUpload', 'uploadedById'],
  ['JournalEntry', 'createdById'],
  ['Repayment', 'createdById'],
  ['DisbursementAttempt', 'resolvedById'],
  ['SystemSetting', 'updatedById'],
  ['NotificationTemplate', 'updatedById'],
];

const TYPE_SELECT = { id: true, kind: true, providerId: true } as const;

@Injectable()
export class PrismaAdoptionStore implements AdoptionStore {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  borrowers() {
    return this.db.borrower.findMany({ where: { mergedIntoId: null }, select: { id: true, phoneNumber: true } });
  }

  async phoneOwner(phoneNumber: string): Promise<string | null> {
    const row = await this.db.borrowerPhone.findUnique({ where: { phoneNumber }, select: { borrowerId: true } });
    return row?.borrowerId ?? null;
  }

  async recordRegistrationPhone(borrowerId: string, phoneNumber: string): Promise<void> {
    await this.db.borrowerPhone.create({
      data: { borrowerId, phoneNumber, isCurrent: true, linkedBy: 'REGISTRATION' },
    });
  }

  productsWithDocuments() {
    return this.db.loanProduct.findMany({
      select: { id: true, providerId: true, name: true, requiredDocuments: true, documentTypeIds: true },
    });
  }

  providerDocumentType(providerId: string, name: string): Promise<CatalogueType | null> {
    return this.db.documentType.findFirst({
      where: { scope: 'PRODUCT', providerId, name, deletedAt: null },
      select: TYPE_SELECT,
    });
  }

  createProviderDocumentType(input: {
    providerId: string;
    name: string;
    description: string;
    kind: string;
    actor: string;
  }): Promise<CatalogueType> {
    return this.db.documentType.create({
      data: {
        scope: 'PRODUCT',
        providerId: input.providerId,
        name: input.name,
        description: input.description,
        kind: input.kind,
        createdBy: input.actor,
        updatedBy: input.actor,
      },
      select: TYPE_SELECT,
    });
  }

  async setProductDocumentTypes(productId: string, ids: readonly string[]): Promise<void> {
    await this.db.loanProduct.update({
      where: { id: productId },
      data: { documentTypeIds: JSON.stringify(ids) },
    });
  }

  async waitingApplications() {
    const rows = await this.db.loanApplication.findMany({
      where: { status: 'SUBMITTED' },
      select: { borrowerId: true, productId: true, documents: true, answers: true },
    });
    return rows.map((a) => ({
      borrowerId: a.borrowerId,
      productId: a.productId,
      uploads: [
        ...a.documents.map(
          (f): LegacyUpload => ({
            key: f.documentKey,
            file: {
              fileName: f.fileName,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              sha256: f.sha256,
              storageName: f.storageName,
            },
            value: null,
            at: f.uploadedAt,
          }),
        ),
        ...a.answers.map(
          (answer): LegacyUpload => ({
            key: answer.documentKey,
            file: null,
            value: answer.value,
            at: answer.answeredAt,
          }),
        ),
      ],
    }));
  }

  async borrowerHasDocument(borrowerId: string, documentTypeId: string): Promise<boolean> {
    return (await this.db.borrowerDocument.count({ where: { borrowerId, documentTypeId } })) > 0;
  }

  async queueBorrowerDocument(borrowerId: string, type: CatalogueType, upload: LegacyUpload): Promise<void> {
    await this.db.borrowerDocument.create({
      data: {
        borrowerId,
        documentTypeId: type.id,
        providerId: type.providerId,
        version: 1,
        status: 'PENDING',
        fileName: upload.file?.fileName ?? null,
        mimeType: upload.file?.mimeType ?? null,
        sizeBytes: upload.file?.sizeBytes ?? null,
        sha256: upload.file?.sha256 ?? null,
        // The same stored file: neither record ever deletes it.
        storageName: upload.file?.storageName ?? null,
        value: upload.value,
        submittedAt: upload.at,
      },
    });
  }

  pendingLegacyChanges(): Promise<number> {
    return this.db.pendingChange.count({ where: { status: 'PENDING' } });
  }

  async legacyStaff(): Promise<LegacyStaff[]> {
    const rows = await this.db.legacyUser.findMany({ include: { role: true } });
    return rows.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      phoneNumber: u.phoneNumber,
      passwordHash: u.password,
      passwordChangeRequired: u.passwordChangeRequired,
      status: u.status,
      providerId: u.providerId,
      lastLoginAt: u.lastLoginAt,
      updatedAt: u.updatedAt,
      role: { name: u.role.name, description: u.role.description, permissions: u.role.permissions },
    }));
  }

  async userMovedFrom(marker: string): Promise<boolean> {
    return (await this.db.user.findFirst({ where: { createdBy: marker }, select: { id: true } })) !== null;
  }

  userByEmail(email: string) {
    return this.db.user.findUnique({ where: { email }, select: { id: true, username: true } });
  }

  async usernameTaken(username: string): Promise<boolean> {
    return (await this.db.user.findUnique({ where: { username }, select: { id: true } })) !== null;
  }

  async roleId(code: string): Promise<string | null> {
    return (await this.db.role.findUnique({ where: { code }, select: { id: true } }))?.id ?? null;
  }

  async createRole(input: {
    code: string;
    name: string;
    description: string | null;
    permissionCodes: readonly string[];
    actor: string;
  }): Promise<string | null> {
    const permissions = await this.db.permission.findMany({
      where: { code: { in: [...input.permissionCodes] } },
      select: { id: true },
    });
    if (permissions.length !== input.permissionCodes.length) return null;
    const role = await this.db.role.create({
      data: {
        code: input.code,
        name: input.name,
        description: input.description,
        createdBy: input.actor,
        updatedBy: input.actor,
        permissions: { create: permissions.map((p) => ({ permissionId: p.id })) },
      },
      select: { id: true },
    });
    return role.id;
  }

  moveStaff({ legacy, existingUserId, username, roleId, marker, actor }: StaffMove): Promise<void> {
    return this.prisma.transaction(async () => {
      const tx = this.prisma.db;
      const id =
        existingUserId ??
        (
          await tx.user.create({
            data: {
              id: randomUUID(),
              username,
              email: legacy.email.toLowerCase(),
              fullName: legacy.fullName.slice(0, 160),
              phoneNumber: legacy.phoneNumber.slice(0, 32),
              // bcrypt is still verified, and replaced by Argon2id at the next sign-in.
              passwordHash: legacy.passwordHash,
              status: legacy.status === 'ACTIVE' ? 'ACTIVE' : 'DISABLED',
              passwordMustChange: legacy.passwordChangeRequired,
              passwordChangedAt: legacy.updatedAt,
              lastLoginAt: legacy.lastLoginAt,
              createdBy: marker,
              updatedBy: actor,
            },
            select: { id: true },
          })
        ).id;
      if (existingUserId) await tx.user.update({ where: { id }, data: { createdBy: marker } });

      const hasRole = await tx.userRole.findUnique({ where: { userId_roleId: { userId: id, roleId } } });
      if (!hasRole) await tx.userRole.create({ data: { userId: id, roleId, assignedBy: actor } });

      if (legacy.providerId) {
        await tx.lendingStaffScope.upsert({
          where: { userId: id },
          create: { userId: id, providerId: legacy.providerId, updatedById: actor },
          update: { providerId: legacy.providerId, updatedById: actor },
        });
      }
      // Everything staff did keeps pointing at them.
      for (const [table, column] of STAFF_COLUMNS) {
        await tx.$executeRawUnsafe(
          `UPDATE [dbo].[${table}] SET [${column}] = @P1 WHERE [${column}] = @P2`,
          id,
          legacy.id,
        );
      }
      await tx.pendingChange.updateMany({
        where: { createdById: id, createdByName: '' },
        data: { createdByName: legacy.fullName },
      });
    });
  }
}
