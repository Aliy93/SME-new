import type { UploadManifest } from '#modules/lending/borrowers/domain/upload.js';

/**
 * Where the pieces of a file wait until the upload is finished. Shared by
 * every backend instance (a piece may reach any of them) and self-cleaning:
 * an upload nobody finishes lapses on its own.
 */
export interface UploadStore {
  /** Records a new upload, forgotten after `ttlSeconds` unless a piece arrives. */
  open(id: string, manifest: UploadManifest, ttlSeconds: number): Promise<void>;
  manifest(id: string): Promise<UploadManifest | null>;
  /** Keeps one piece (base64), and the whole upload for another `ttlSeconds`. */
  putPart(id: string, index: number, content: string, ttlSeconds: number): Promise<void>;
  /** The pieces in order, as base64; null where one never arrived or has lapsed. */
  parts(id: string, count: number): Promise<Array<string | null>>;
  discard(id: string, count: number): Promise<void>;
}

export const UPLOAD_STORE = Symbol('UploadStore');
