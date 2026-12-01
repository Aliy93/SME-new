import { Inject, Injectable } from '@nestjs/common';
import { KEY_VALUE_STORE, type KeyValueStore } from '#core/infrastructure/kv/key-value-store.js';
import type { UploadManifest } from '../domain/upload.js';
import type { UploadStore } from '../application/ports/upload-store.port.js';

const manifestKey = (id: string) => `lending:upload:${id}`;
const partKey = (id: string, index: number) => `lending:upload:${id}:${index}`;
const ownerKey = (borrowerId: string) => `lending:uploads-of:${borrowerId}`;

/**
 * Upload pieces in the key/value store (Redis in production, so any backend
 * instance can take the next piece), each with the upload's time to live, and
 * per borrower the set of uploads they have open.
 */
@Injectable()
export class KvUploadStore implements UploadStore {
  constructor(@Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore) {}

  async open(id: string, manifest: UploadManifest, ttlSeconds: number): Promise<void> {
    await this.kv.set(manifestKey(id), JSON.stringify(manifest), { ttlSeconds });
    await this.kv.setAdd(ownerKey(manifest.borrowerId), id, ttlSeconds);
  }

  async manifest(id: string): Promise<UploadManifest | null> {
    const raw = await this.kv.get(manifestKey(id));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as UploadManifest;
    } catch {
      return null;
    }
  }

  async putPart(id: string, manifest: UploadManifest, index: number, content: string, ttlSeconds: number) {
    await this.kv.set(partKey(id, index), content, { ttlSeconds });
    await this.kv.expire(manifestKey(id), ttlSeconds);
    await this.kv.expire(ownerKey(manifest.borrowerId), ttlSeconds);
  }

  parts(id: string, count: number): Promise<Array<string | null>> {
    return Promise.all(Array.from({ length: count }, (_, index) => this.kv.get(partKey(id, index))));
  }

  openOf(borrowerId: string): Promise<string[]> {
    return this.kv.setMembers(ownerKey(borrowerId));
  }

  async discard(id: string, manifest: UploadManifest): Promise<void> {
    await this.kv.delete(manifestKey(id), ...Array.from({ length: manifest.parts }, (_, index) => partKey(id, index)));
    await this.kv.setRemove(ownerKey(manifest.borrowerId), id);
  }

  forget(borrowerId: string, id: string): Promise<void> {
    return this.kv.setRemove(ownerKey(borrowerId), id);
  }
}
