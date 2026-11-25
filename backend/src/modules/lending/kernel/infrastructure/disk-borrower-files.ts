import { createHash } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type { DocumentKind } from '#modules/lending/domain/document-kinds.js';
import {
  DOCUMENT_FILE_TYPES,
  STORAGE_NAME,
  documentFileProblem,
  sniffDocumentType,
  storedFileName,
} from '#modules/lending/domain/document-files.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { BorrowerFiles, StoredFile } from '../application/ports/borrower-files.port.js';

/**
 * Borrower files on local disk (DOCUMENTS_DIR, default ./storage/documents),
 * outside the web root, under generated names. A SHA-256 of the content is
 * kept so a reviewer can show the file they approved is the file on record.
 */
@Injectable()
export class DiskBorrowerFiles implements BorrowerFiles {
  private readonly directory: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.directory = path.resolve(config.lending.documentsDir);
  }

  async store(bytes: Uint8Array, kind: DocumentKind, name: string): Promise<StoredFile> {
    const problem = documentFileProblem(bytes, kind, name);
    if (problem) throw new ApiError(400, problem, 'file');
    const mimeType = sniffDocumentType(bytes)!;
    const storageName = `${globalThis.crypto.randomUUID()}.${DOCUMENT_FILE_TYPES[mimeType]!.extension}`;
    await mkdir(this.directory, { recursive: true });
    await writeFile(path.join(this.directory, storageName), bytes, { flag: 'wx' });
    return {
      fileName: storedFileName(name, bytes),
      storageName,
      mimeType,
      sizeBytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  /** The path of a stored name, or null when it is not a name we generated. */
  resolve(storageName: string): string | null {
    if (!STORAGE_NAME.test(storageName)) return null;
    const resolved = path.join(this.directory, storageName);
    return path.dirname(resolved) === this.directory ? resolved : null;
  }

  async read(storageName: string): Promise<Uint8Array | null> {
    const filePath = this.resolve(storageName);
    if (!filePath) return null;
    try {
      return new Uint8Array(await readFile(filePath));
    } catch {
      return null;
    }
  }

  async discard(storageName: string): Promise<void> {
    const filePath = this.resolve(storageName);
    if (filePath) await unlink(filePath).catch(() => undefined);
  }
}
