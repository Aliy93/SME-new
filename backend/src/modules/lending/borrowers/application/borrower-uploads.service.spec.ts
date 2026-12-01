import { createHash } from 'node:crypto';
import { UPLOAD_PART_BYTES, type UploadManifest } from '#modules/lending/borrowers/domain/upload.js';
import type { UploadStore } from './ports/upload-store.port.js';
import { BorrowerUploads } from './borrower-uploads.service.js';

/** The key/value store's behaviour, in memory. */
function memoryStore(): UploadStore & {
  pieces: Map<string, string>;
  manifests: Map<string, UploadManifest>;
  owners: Map<string, Set<string>>;
} {
  const manifests = new Map<string, UploadManifest>();
  const pieces = new Map<string, string>();
  const owners = new Map<string, Set<string>>();
  const of = (borrowerId: string) => owners.get(borrowerId) ?? owners.set(borrowerId, new Set()).get(borrowerId)!;
  return {
    pieces,
    manifests,
    owners,
    open: (id, manifest) => {
      manifests.set(id, manifest);
      of(manifest.borrowerId).add(id);
      return Promise.resolve();
    },
    manifest: (id) => Promise.resolve(manifests.get(id) ?? null),
    putPart: (id, _manifest, index, content) => Promise.resolve(void pieces.set(`${id}:${index}`, content)),
    parts: (id, count) => Promise.resolve(Array.from({ length: count }, (_, i) => pieces.get(`${id}:${i}`) ?? null)),
    openOf: (borrowerId) => Promise.resolve([...of(borrowerId)]),
    discard: (id, manifest) => {
      manifests.delete(id);
      for (let i = 0; i < manifest.parts; i++) pieces.delete(`${id}:${i}`);
      of(manifest.borrowerId).delete(id);
      return Promise.resolve();
    },
    forget: (borrowerId, id) => Promise.resolve(void of(borrowerId).delete(id)),
  };
}

/** A file of `size` bytes with varied content, and its pieces as the app sends them. */
function file(size: number) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) % 256;
  const pieces: string[] = [];
  for (let at = 0; at < size; at += UPLOAD_PART_BYTES) {
    pieces.push(bytes.subarray(at, at + UPLOAD_PART_BYTES).toString('base64'));
  }
  return { bytes, pieces, sha256: createHash('sha256').update(bytes).digest('hex') };
}

describe('a file sent in pieces', () => {
  it('is put back together exactly, whatever order the pieces came in', async () => {
    const store = memoryStore();
    const uploads = new BorrowerUploads(store);
    const sent = file(900 * 1024);
    const started = await uploads.start('b-1', { fileName: 'National ID.pdf', size: sent.bytes.length, sha256: sent.sha256 });
    expect(started).toMatchObject({ partBytes: UPLOAD_PART_BYTES, parts: 5 });

    for (const index of [4, 0, 2, 1, 3]) {
      await uploads.putPart('b-1', started.uploadId, index, sent.pieces[index]!);
    }
    const whole = await uploads.assemble('b-1', started.uploadId);
    expect(whole.name).toBe('National ID.pdf');
    expect(Buffer.from(whole.bytes).equals(sent.bytes)).toBe(true);

    // Kept until the document is stored, then gone.
    await uploads.discard('b-1', started.uploadId);
    expect(store.pieces.size).toBe(0);
    await expect(uploads.assemble('b-1', started.uploadId)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses what was not announced: too large, empty, or a script by its name', async () => {
    const uploads = new BorrowerUploads(memoryStore());
    await expect(uploads.start('b-1', { fileName: 'a.pdf', size: 5 * 1024 * 1024 + 1, sha256: null })).rejects.toMatchObject({ status: 400 });
    await expect(uploads.start('b-1', { fileName: 'a.pdf', size: 0, sha256: null })).rejects.toMatchObject({ status: 400 });
    await expect(uploads.start('b-1', { fileName: 'run.exe', size: 10, sha256: null })).rejects.toMatchObject({ status: 400 });
  });

  it('takes a piece only of its exact length and place', async () => {
    const uploads = new BorrowerUploads(memoryStore());
    const sent = file(UPLOAD_PART_BYTES + 10);
    const { uploadId } = await uploads.start('b-1', { fileName: 'a.pdf', size: sent.bytes.length, sha256: null });
    await expect(uploads.putPart('b-1', uploadId, 2, sent.pieces[0]!)).rejects.toMatchObject({ status: 400 });
    await expect(uploads.putPart('b-1', uploadId, 1, sent.pieces[0]!)).rejects.toMatchObject({ status: 400 });
    await expect(uploads.putPart('b-1', uploadId, 0, 'not base64!')).rejects.toMatchObject({ status: 400 });
    await expect(uploads.putPart('b-1', uploadId, 1, sent.pieces[1]!)).resolves.toEqual({ parts: 2 });
  });

  it('is another borrower’s to nobody else', async () => {
    const uploads = new BorrowerUploads(memoryStore());
    const sent = file(100);
    const { uploadId } = await uploads.start('b-1', { fileName: 'a.pdf', size: 100, sha256: null });
    await expect(uploads.putPart('b-2', uploadId, 0, sent.pieces[0]!)).rejects.toMatchObject({ status: 404 });
    await uploads.putPart('b-1', uploadId, 0, sent.pieces[0]!);
    await expect(uploads.assemble('b-2', uploadId)).rejects.toMatchObject({ status: 404 });
  });

  it('keeps at most three unfinished per borrower, dropping the oldest', async () => {
    const store = memoryStore();
    const uploads = new BorrowerUploads(store);
    const sent = file(100);
    const ids: string[] = [];
    for (let n = 0; n < 4; n++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, 1, 10, n)));
      ids.push((await uploads.start('b-1', { fileName: 'a.pdf', size: 100, sha256: null })).uploadId);
    }
    vi.useRealTimers();
    expect([...store.manifests.keys()].sort()).toEqual(ids.slice(1).sort());
    await expect(uploads.putPart('b-1', ids[0]!, 0, sent.pieces[0]!)).rejects.toMatchObject({ status: 404 });
    await expect(uploads.putPart('b-1', ids[3]!, 0, sent.pieces[0]!)).resolves.toEqual({ parts: 1 });

    // Another borrower's uploads are theirs to count.
    await uploads.start('b-2', { fileName: 'a.pdf', size: 100, sha256: null });
    expect(store.manifests.size).toBe(4);
  });

  it('forgets uploads that lapsed on their own', async () => {
    const store = memoryStore();
    const uploads = new BorrowerUploads(store);
    const { uploadId } = await uploads.start('b-1', { fileName: 'a.pdf', size: 100, sha256: null });
    store.manifests.delete(uploadId); // what the store's time to live does
    await uploads.start('b-1', { fileName: 'b.pdf', size: 100, sha256: null });
    expect(store.owners.get('b-1')!.has(uploadId)).toBe(false);
  });

  it('says so when a piece is missing or the whole does not match its fingerprint', async () => {
    const uploads = new BorrowerUploads(memoryStore());
    const sent = file(2 * UPLOAD_PART_BYTES);
    const missing = await uploads.start('b-1', { fileName: 'a.pdf', size: sent.bytes.length, sha256: sent.sha256 });
    await uploads.putPart('b-1', missing.uploadId, 0, sent.pieces[0]!);
    await expect(uploads.assemble('b-1', missing.uploadId)).rejects.toMatchObject({ status: 409 });

    const damaged = await uploads.start('b-1', { fileName: 'a.pdf', size: sent.bytes.length, sha256: 'a'.repeat(64) });
    await uploads.putPart('b-1', damaged.uploadId, 0, sent.pieces[0]!);
    await uploads.putPart('b-1', damaged.uploadId, 1, sent.pieces[1]!);
    await expect(uploads.assemble('b-1', damaged.uploadId)).rejects.toMatchObject({
      status: 400,
      message: 'The file arrived damaged. Please send it again.',
    });
  });
});
