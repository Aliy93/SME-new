import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ACTIVE_NAME_MESSAGE, hasActiveExtension } from '#core/domain/uploads.js';
import { MAX_DOCUMENT_BYTES } from '#modules/lending/domain/document-files.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import {
  isBase64,
  MAX_OPEN_UPLOADS,
  partSize,
  SHA256_HEX,
  UPLOAD_PART_BYTES,
  UPLOAD_TTL_SECONDS,
  uploadParts,
  type UploadManifest,
} from '../domain/upload.js';
import { UPLOAD_STORE, type UploadStore } from './ports/upload-store.port.js';

const EXPIRED = 'This upload has expired. Please send the file again.';

/**
 * A borrower's file sent in pieces (see domain/upload.ts): started with its
 * name, size and fingerprint, filled piece by piece, then put together and
 * checked when the document is submitted. Only the borrower who started an
 * upload can add to it or use it. The file is checked as a document (type,
 * size, name, picture size) when it is stored, exactly as one sent whole.
 *
 * A borrower has at most MAX_OPEN_UPLOADS unfinished: starting another drops
 * the oldest, so what one borrower can keep in the store stays small.
 */
@Injectable()
export class BorrowerUploads {
  constructor(@Inject(UPLOAD_STORE) private readonly store: UploadStore) {}

  async start(
    borrowerId: string,
    input: { fileName: string; size: number; sha256: string | null },
  ): Promise<{ uploadId: string; partBytes: number; parts: number; expiresAt: Date }> {
    const fileName = input.fileName.trim();
    if (!fileName || fileName.length > 255) throw new ApiError(400, 'Name the file.', 'fileName');
    if (hasActiveExtension(fileName)) throw new ApiError(400, ACTIVE_NAME_MESSAGE, 'fileName');
    if (!Number.isInteger(input.size) || input.size < 1) throw new ApiError(400, 'The file is empty.', 'size');
    if (input.size > MAX_DOCUMENT_BYTES) throw new ApiError(400, 'The file is larger than 5 MB.', 'size');
    if (input.sha256 !== null && !SHA256_HEX.test(input.sha256)) {
      throw new ApiError(400, 'The file fingerprint is not a SHA-256.', 'sha256');
    }
    await this.makeRoom(borrowerId);
    const uploadId = globalThis.crypto.randomUUID();
    const manifest: UploadManifest = {
      borrowerId,
      fileName,
      size: input.size,
      sha256: input.sha256?.toLowerCase() ?? null,
      parts: uploadParts(input.size),
      startedAt: Date.now(),
    };
    await this.store.open(uploadId, manifest, UPLOAD_TTL_SECONDS);
    return {
      uploadId,
      partBytes: UPLOAD_PART_BYTES,
      parts: manifest.parts,
      expiresAt: new Date(Date.now() + UPLOAD_TTL_SECONDS * 1000),
    };
  }

  /** Keeps one piece; it must be exactly as long as its place in the file says. */
  async putPart(borrowerId: string, uploadId: string, index: number, content: string): Promise<{ parts: number }> {
    const manifest = await this.own(borrowerId, uploadId);
    if (!Number.isInteger(index) || index < 0 || index >= manifest.parts) {
      throw new ApiError(400, 'This file has no such piece.', 'index');
    }
    if (!isBase64(content)) throw new ApiError(400, 'This piece is not valid base64.', 'content');
    const expected = partSize(manifest.size, index);
    if (Buffer.byteLength(content, 'base64') !== expected) {
      throw new ApiError(400, `This piece should hold ${expected} bytes.`, 'content');
    }
    await this.store.putPart(uploadId, manifest, index, content, UPLOAD_TTL_SECONDS);
    return { parts: manifest.parts };
  }

  /**
   * The whole file, checked against what was announced. The upload stays
   * until `discard`, so a submission refused for another reason (an expiry
   * date missing) can be sent again without the file.
   */
  async assemble(borrowerId: string, uploadId: string): Promise<{ name: string; bytes: Uint8Array }> {
    const manifest = await this.own(borrowerId, uploadId);
    const parts = await this.store.parts(uploadId, manifest.parts);
    if (parts.some((part) => part === null)) {
      throw new ApiError(409, 'Some pieces of the file did not arrive. Please send it again.', 'uploadId');
    }
    const bytes = Buffer.concat(parts.map((part) => Buffer.from(part!, 'base64')));
    if (bytes.byteLength !== manifest.size) {
      throw new ApiError(409, 'The file did not arrive whole. Please send it again.', 'uploadId');
    }
    if (manifest.sha256 && createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) {
      throw new ApiError(400, 'The file arrived damaged. Please send it again.', 'uploadId');
    }
    return { name: manifest.fileName, bytes: new Uint8Array(bytes) };
  }

  async discard(borrowerId: string, uploadId: string): Promise<void> {
    const manifest = await this.store.manifest(uploadId);
    if (manifest?.borrowerId === borrowerId) await this.store.discard(uploadId, manifest);
  }

  /** Leaves room for one more upload: lapsed ones are forgotten, the oldest beyond the limit dropped. */
  private async makeRoom(borrowerId: string): Promise<void> {
    const open: Array<{ id: string; manifest: UploadManifest }> = [];
    for (const id of await this.store.openOf(borrowerId)) {
      const manifest = await this.store.manifest(id);
      if (manifest?.borrowerId === borrowerId) open.push({ id, manifest });
      else await this.store.forget(borrowerId, id);
    }
    open.sort((a, b) => (a.manifest.startedAt ?? 0) - (b.manifest.startedAt ?? 0));
    while (open.length >= MAX_OPEN_UPLOADS) {
      const oldest = open.shift()!;
      await this.store.discard(oldest.id, oldest.manifest);
    }
  }

  /** The upload, when it exists and is this borrower's (another's is "not there" too). */
  private async own(borrowerId: string, uploadId: string): Promise<UploadManifest> {
    const manifest = await this.store.manifest(uploadId);
    if (manifest?.borrowerId !== borrowerId) throw new ApiError(404, EXPIRED, 'uploadId');
    return manifest;
  }
}
