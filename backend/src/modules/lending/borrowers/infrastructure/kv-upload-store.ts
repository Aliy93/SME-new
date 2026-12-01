import { Inject, Injectable } from '@nestjs/common';
import { KEY_VALUE_STORE, type KeyValueStore } from '#core/infrastructure/kv/key-value-store.js';
import type { UploadManifest } from '../domain/upload.js';
import type { UploadStore } from '../application/ports/upload-store.port.js';

const manifestKey = (id: string) => `lending:upload:${id}`;
const partKey = (id: string, index: number) => `lending:upload:${id}:${index}`;

/**
 * Upload pieces in the key/value store (Redis in production, so any backend
 * instance can take the next piece), each with the upload's time to live.
 */
@Injectable()
export class KvUploadStore implements UploadStore {
  constructor(@Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore) {}

  async open(id: string, manifest: UploadManifest, ttlSeconds: number): Promise<void> {
    await this.kv.set(manifestKey(id), JSON.stringify(manifest), { ttlSeconds });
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

  async putPart(id: string, index: number, content: string, ttlSeconds: number): Promise<void> {
    await this.kv.set(partKey(id, index), content, { ttlSeconds });
    await this.kv.expire(manifestKey(id), ttlSeconds);
  }

  parts(id: string, count: number): Promise<Array<string | null>> {
    return Promise.all(Array.from({ length: count }, (_, index) => this.kv.get(partKey(id, index))));
  }

  async discard(id: string, count: number): Promise<void> {
    await this.kv.delete(manifestKey(id), ...Array.from({ length: count }, (_, index) => partKey(id, index)));
  }
}
