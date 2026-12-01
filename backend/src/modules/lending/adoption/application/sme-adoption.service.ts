import { Inject, Injectable } from '@nestjs/common';
import { codesFromMatrix, LENDING_ROLES } from '#modules/lending/domain/access/permission-codes.js';
import {
  expandTabPermissions,
  parsePermissions,
  sanitizePermissions,
} from '#modules/lending/domain/access/permissions.js';
import { parseRequiredDocuments } from '#modules/lending/domain/document-files.js';
import { parseDocumentTypeIds } from '#modules/lending/domain/document-requirements.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { signInPhone } from '#modules/users/domain/sign-in.js';
import {
  ADOPTION_STORE,
  type AdoptionStore,
  type CatalogueType,
  type LegacyStaff,
} from './ports/adoption-store.port.js';

const ACTOR = 'migration:sme-staff';
const marker = (legacyId: string) => `sme-l:${legacyId}`;

const BUILT_IN_ROLES: Record<string, string> = {
  'super admin': 'SUPER_ADMIN',
  auditor: 'AUDITOR',
  ...Object.fromEntries(LENDING_ROLES.map((r) => [r.name.toLowerCase(), r.code])),
};

const roleCodeOf = (name: string) =>
  name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

export interface StaffMoveLine {
  email: string;
  username: string;
  role: string;
  roleCreated: boolean;
  providerScoped: boolean;
  joinsExisting: boolean;
}

/**
 * One-off steps for a database that came from SME Lending. Each is safe to
 * repeat: what was already done is recognised and skipped.
 */
@Injectable()
export class SmeAdoption {
  constructor(
    @Inject(ADOPTION_STORE) private readonly store: AdoptionStore,
    private readonly audit: LendingAuditTrail,
  ) {}

  /**
   * Puts every borrower's current number into their phone history. Sign-in
   * resolves a borrower through that history, so a borrower whose number
   * predates it would otherwise only be found by the column on their record —
   * exactly the lookup that misses a changed number.
   */
  async backfillPhones(): Promise<{ added: number; present: number; conflicts: string[] }> {
    const borrowers = await this.store.borrowers();
    let added = 0;
    const conflicts: string[] = [];
    for (const borrower of borrowers) {
      const owner = await this.store.phoneOwner(borrower.phoneNumber);
      if (owner) {
        if (owner !== borrower.id) conflicts.push(borrower.phoneNumber);
        continue;
      }
      await this.store.recordRegistrationPhone(borrower.id, borrower.phoneNumber);
      added += 1;
    }
    return { added, present: borrowers.length - added, conflicts };
  }

  /**
   * Moves products and waiting applications onto the document catalogue.
   * Products used to name their documents in free text, and borrowers uploaded
   * them with each application. For each product that still has such a list and
   * asks for nothing from the catalogue yet, every document becomes a document
   * type of the product's provider (reusing one of the same name) and the
   * product asks for those. Files and answers already uploaded with
   * applications still waiting for review become the borrower's documents,
   * waiting for the provider's staff, so those applications do not stall.
   */
  async migrateDocuments(): Promise<{
    productsMoved: number;
    typesCreated: number;
    uploadsQueued: number;
    products: Array<{ name: string; documents: string[] }>;
  }> {
    let typesCreated = 0;
    let uploadsQueued = 0;
    const moved: Array<{ name: string; documents: string[] }> = [];
    /** `${productId}:${legacyKey}` → document type, for the uploads below. */
    const typeFor = new Map<string, CatalogueType>();

    for (const product of await this.store.productsWithDocuments()) {
      const legacy = parseRequiredDocuments(product.requiredDocuments);
      if (legacy.length === 0) continue;
      // Already on the catalogue: map what exists by name, but never re-add what was deliberately dropped.
      const alreadyMoved = parseDocumentTypeIds(product.documentTypeIds).length > 0;
      const ids: string[] = [];
      for (const doc of legacy) {
        let type = await this.store.providerDocumentType(product.providerId, doc.name);
        if (!type && !alreadyMoved) {
          type = await this.store.createProviderDocumentType({
            providerId: product.providerId,
            name: doc.name,
            description: doc.description ?? '',
            kind: doc.type,
            actor: 'SYSTEM',
          });
          typesCreated += 1;
        }
        if (!type) continue;
        ids.push(type.id);
        typeFor.set(`${product.id}:${doc.key}`, type);
      }
      if (!alreadyMoved && ids.length) {
        await this.store.setProductDocumentTypes(product.id, [...new Set(ids)]);
        moved.push({ name: product.name, documents: legacy.map((d) => d.name) });
      }
    }

    for (const application of await this.store.waitingApplications()) {
      for (const upload of application.uploads) {
        const type = typeFor.get(`${application.productId}:${upload.key}`);
        if (!type) continue;
        // Given in the other form (a file for a typed document, or the reverse): the borrower sends it again.
        if ((type.kind === 'TEXT') !== (upload.value !== null)) continue;
        if (await this.store.borrowerHasDocument(application.borrowerId, type.id)) continue;
        await this.store.queueBorrowerDocument(application.borrowerId, type, upload);
        uploadsQueued += 1;
      }
    }

    if (moved.length || typesCreated || uploadsQueued) {
      await this.audit.record({
        actorId: 'SYSTEM',
        actorType: 'SYSTEM',
        action: 'DOCUMENTS_MIGRATED',
        details: { productsMoved: moved.length, typesCreated, uploadsQueuedForReview: uploadsQueued },
      });
    }
    return { productsMoved: moved.length, typesCreated, uploadsQueued, products: moved };
  }

  /**
   * Moves SME Lending's staff accounts to AppCore. Each account becomes an
   * AppCore user with the same e-mail, name and phone; the password hash is
   * carried over, so people sign in with the password they have (an account
   * that still had to change its first password must do so here too). SME
   * roles map to AppCore roles: Super Admin → SUPER_ADMIN, Auditor → AUDITOR,
   * the lending roles by name; any other role is created with the permission
   * codes its matrix granted. A provider-scoped account keeps its provider,
   * and everything staff did keeps pointing at them. SME's own User, Role,
   * Session and AuditLog tables are left as they are.
   */
  async migrateStaff(options: { dryRun: boolean }): Promise<{
    found: number;
    moved: number;
    skipped: number;
    /** SME change requests still undecided: their makers submit them again here. */
    pendingLegacyChanges: number;
    lines: StaffMoveLine[];
  }> {
    const staff = await this.store.legacyStaff();
    const lines: StaffMoveLine[] = [];
    let moved = 0;
    let skipped = 0;
    for (const legacy of staff) {
      if (await this.store.userMovedFrom(marker(legacy.id))) {
        skipped += 1;
        continue;
      }
      const sameEmail = await this.store.userByEmail(legacy.email.toLowerCase());
      const role = await this.ensureRole(legacy.role, options.dryRun);
      const username = sameEmail?.username ?? (await this.signInNameFor(legacy));
      lines.push({
        email: legacy.email,
        username,
        role: role.code,
        roleCreated: role.created,
        providerScoped: legacy.providerId !== null,
        joinsExisting: sameEmail !== null,
      });
      if (options.dryRun || !role.id) continue;
      await this.store.moveStaff({
        // The number in the form staff sign in with (as it was when it is not a mobile number).
        legacy: { ...legacy, phoneNumber: signInPhone(legacy.phoneNumber) ?? legacy.phoneNumber },
        existingUserId: sameEmail?.id ?? null,
        username,
        roleId: role.id,
        marker: marker(legacy.id),
        actor: ACTOR,
      });
      moved += 1;
    }
    return {
      found: staff.length,
      moved,
      skipped,
      pendingLegacyChanges: await this.store.pendingLegacyChanges(),
      lines,
    };
  }

  private async ensureRole(
    legacy: LegacyStaff['role'],
    dryRun: boolean,
  ): Promise<{ id: string | null; code: string; created: boolean }> {
    const builtIn = BUILT_IN_ROLES[legacy.name.toLowerCase()];
    const code = builtIn ?? roleCodeOf(legacy.name);
    const existing = await this.store.roleId(code);
    if (existing) return { id: existing, code, created: false };
    if (builtIn) {
      throw new ApiError(409, `AppCore role ${code} is missing. Run "permissions:sync" first.`);
    }
    if (dryRun) return { id: null, code, created: true };
    const id = await this.store.createRole({
      code,
      name: legacy.name.slice(0, 120),
      description: legacy.description?.slice(0, 500) ?? null,
      permissionCodes: codesFromMatrix(
        sanitizePermissions(expandTabPermissions(parsePermissions(legacy.permissions))),
      ),
      actor: ACTOR,
    });
    if (!id) {
      throw new ApiError(
        409,
        'The lending permissions are not in the catalogue yet. Run "permissions:sync" first.',
      );
    }
    return { id, code, created: true };
  }

  /**
   * Staff sign in with their mobile number. One whose number is missing, is not
   * a mobile number or already signs someone in keeps a name from their e-mail
   * until an administrator gives them a number.
   */
  private async signInNameFor(legacy: LegacyStaff): Promise<string> {
    const phone = signInPhone(legacy.phoneNumber);
    if (phone && !(await this.store.usernameTaken(phone))) return phone;
    return this.freeUsername(legacy.email);
  }

  private async freeUsername(email: string): Promise<string> {
    const base =
      (email.split('@')[0] ?? 'user')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '.')
        .replace(/^[._-]+|[._-]+$/g, '')
        .slice(0, 56) || 'user';
    for (let n = 0; n < 1000; n += 1) {
      const candidate = n === 0 ? base : `${base}${n + 1}`;
      if (!(await this.store.usernameTaken(candidate))) return candidate;
    }
    throw new ApiError(409, `No free username could be derived from ${email}.`);
  }
}
