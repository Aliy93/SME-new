import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { cleanFileName } from '#modules/lending/domain/document-files.js';
import {
  ListUploadError,
  parseListFile,
  type ParsedList,
} from '#modules/lending/domain/eligibility-list.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { containsMarkup } from '#core/domain/plain-text.js';
import { ACTIVE_NAME_MESSAGE, hasActiveExtension } from '#core/domain/uploads.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  SPREADSHEET_READER,
  type SpreadsheetReader,
} from '#modules/lending/kernel/application/ports/spreadsheet-reader.port.js';
import { assertWholeProvider } from '#modules/lending/kernel/application/staff-scope.js';
import {
  ELIGIBILITY_LISTS,
  PROVIDERS,
  type EligibilityListRepository,
  type ProviderRepository,
} from '../domain/catalogue.repositories.js';
import { EligibilityList } from '../domain/eligibility-list.entity.js';

export interface UploadedFile {
  name: string;
  bytes: Uint8Array;
}

export interface ImportSummary {
  added: number;
  /** Already on the list (append), so nothing changed for them. */
  unchanged: number;
  /** Taken off by a replace. */
  removed: number;
  duplicatesInFile: number;
  rejected: number;
  /** Distinct valid numbers in the file. */
  inFile: number;
  /** Numbers on the list once the file is loaded. */
  total: number;
}

/** Long enough for a 50,000-row list; a replace must never be left half-applied. */
const IMPORT_TRANSACTION = { timeoutMs: 180_000, maxWaitMs: 10_000 };

const actorOf = (principal: Principal) => ({ id: principal.userId, name: principal.username });

/**
 * Saved customer lists: uploaded from a spreadsheet, attached to products.
 * Uploads are audit-logged rather than queued for approval, like scoring data.
 */
@Injectable()
export class EligibilityListsUseCases {
  constructor(
    @Inject(ELIGIBILITY_LISTS) private readonly lists: EligibilityListRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(SPREADSHEET_READER) private readonly spreadsheets: SpreadsheetReader,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
  ) {}

  list(principal: Principal, providerId: string): Promise<EligibilityList[]> {
    assertWholeProvider(principal, providerId, 'Provider');
    return this.lists.list(providerId);
  }

  async find(principal: Principal, listId: string): Promise<EligibilityList> {
    const list = await this.lists.findById(listId);
    if (!list) throw new ApiError(404, 'List not found.');
    assertWholeProvider(principal, list.providerId, 'List');
    return list;
  }

  private parse(file: UploadedFile): ParsedList {
    if (hasActiveExtension(file.name)) throw new ApiError(400, ACTIVE_NAME_MESSAGE, 'file');
    try {
      const parsed = parseListFile(file.bytes, file.name, (b) => this.spreadsheets.rows(b));
      if (parsed.entries.length === 0) {
        throw new ApiError(
          400,
          parsed.rejections.length > 0
            ? `No usable phone numbers were found — ${parsed.rejections.length} row(s) could not be read.`
            : 'No phone numbers were found in the file.',
          'file',
        );
      }
      return parsed;
    } catch (error) {
      if (error instanceof ListUploadError) throw new ApiError(400, error.message, 'file');
      throw error;
    }
  }

  async create(
    principal: Principal,
    input: { providerId: string; name: string; description: string | null; file: UploadedFile },
  ): Promise<{ list: EligibilityList; summary: ImportSummary; parsed: ParsedList }> {
    assertWholeProvider(principal, input.providerId, 'Provider');
    if (!(await this.providers.exists(input.providerId))) throw new ApiError(404, 'Provider not found.');
    const name = input.name.trim().slice(0, 80);
    if (name.length < 2) throw new ApiError(400, 'Name the list, e.g. "Payroll customers – March".', 'name');
    const description = input.description?.trim().slice(0, 300) || null;
    if (containsMarkup(name) || (description && containsMarkup(description))) {
      throw new ApiError(400, 'HTML and script tags are not allowed here.', 'name');
    }
    const parsed = this.parse(input.file);
    if (await this.lists.nameTaken(input.providerId, name)) {
      throw new ApiError(409, 'This provider already has a list with that name.', 'name');
    }
    const fileName = cleanFileName(input.file.name);
    const list = await this.tx.run(async () => {
      const saved = await this.lists.save(
        EligibilityList.create({ providerId: input.providerId, name, description, fileName }, actorOf(principal)),
      );
      await this.lists.writeEntries(saved.id, parsed.entries, 'append');
      return saved;
    }, IMPORT_TRANSACTION).then((saved) => this.find(principal, saved.id));

    const summary: ImportSummary = {
      added: parsed.entries.length,
      unchanged: 0,
      removed: 0,
      duplicatesInFile: parsed.duplicates,
      rejected: parsed.rejections.length,
      inFile: parsed.entries.length,
      total: list.entryCount,
    };
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'ELIGIBILITY_LIST_CREATED',
      entity: 'EligibilityList',
      entityId: list.id,
      details: { providerId: input.providerId, name, fileName, ...summary },
    });
    return { list, summary, parsed };
  }

  /** `replace` makes the list exactly the file; `append` adds the file's customers. */
  async import(
    principal: Principal,
    listId: string,
    mode: 'replace' | 'append',
    file: UploadedFile,
  ): Promise<{ list: EligibilityList; summary: ImportSummary; parsed: ParsedList }> {
    const before = await this.find(principal, listId);
    const parsed = this.parse(file);
    const fileName = cleanFileName(file.name);
    const existing = new Set(await this.lists.phoneNumbers(listId));
    const newcomers = parsed.entries.filter((e) => !existing.has(e.phoneNumber));

    await this.tx.run(async () => {
      await this.lists.writeEntries(listId, mode === 'replace' ? parsed.entries : newcomers, mode);
      before.revise({ fileName }, actorOf(principal));
      await this.lists.update(before);
    }, IMPORT_TRANSACTION);
    // As stored now: the count the page shows.
    const list = await this.find(principal, listId);

    const incoming = new Set(parsed.entries.map((e) => e.phoneNumber));
    const summary: ImportSummary = {
      added: newcomers.length,
      unchanged: parsed.entries.length - newcomers.length,
      removed: mode === 'replace' ? [...existing].filter((phone) => !incoming.has(phone)).length : 0,
      duplicatesInFile: parsed.duplicates,
      rejected: parsed.rejections.length,
      inFile: parsed.entries.length,
      total: list.entryCount,
    };
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'ELIGIBILITY_LIST_IMPORTED',
      entity: 'EligibilityList',
      entityId: listId,
      details: { mode, fileName, ...summary },
    });
    return { list, summary, parsed };
  }

  /**
   * Deletes a list no product uses. A list still attached is refused rather
   * than detached: taking it off would open the product to every borrower.
   */
  async delete(principal: Principal, listId: string): Promise<EligibilityList> {
    const list = await this.find(principal, listId);
    const products = await this.lists.productNames(listId);
    if (products.length > 0) {
      throw new ApiError(
        409,
        `${list.name} is used by ${products.join(', ')}. Choose another list for ${
          products.length === 1 ? 'that product' : 'those products'
        } first.`,
      );
    }
    // Entries go with it through the cascade.
    await this.lists.delete(listId);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'ELIGIBILITY_LIST_DELETED',
      entity: 'EligibilityList',
      entityId: listId,
      details: { name: list.name, entries: list.entryCount },
    });
    return list;
  }

  async entries(principal: Principal, listId: string) {
    const list = await this.find(principal, listId);
    return { list, entries: await this.lists.entries(listId) };
  }

  /** Whether any of these numbers is on the list. */
  isOnList(listId: string, phoneNumbers: readonly string[]): Promise<boolean> {
    return this.lists.isOnList(listId, phoneNumbers);
  }

  /** "Name (1,234 customers)" per list id, for the review screen. */
  async labels(): Promise<Map<string, string>> {
    const providers = await this.providers.list();
    const all = (await Promise.all(providers.map((p) => this.lists.list(p.id)))).flat();
    return new Map(
      all.map((l) => [l.id, `${l.name} (${l.entryCount.toLocaleString('en-US')} customers)`]),
    );
  }
}
