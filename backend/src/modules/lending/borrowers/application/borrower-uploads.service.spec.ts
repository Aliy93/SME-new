import { createHash } from 'node:crypto';
import { UPLOAD_PART_BYTES, type UploadManifest } from '#modules/lending/borrowers/domain/upload.js';
import type { UploadStore } from './ports/upload-store.port.js';
import { BorrowerUploads } from './borrower-uploads.service.js';

/** The key/value store's behaviour, in memory. */
function memoryStore(): UploadStore & { pieces: Map<string, string> } {
  const manifests = new Map<string, UploadManifest>();
  const pieces = new Map<string, string>();
  return {
    pieces,
    open: (id, manifest) => Promise.resolve(void manifests.set(id, manifest)),
    manifest: (id) => Promise.resolve(manifests.get(id) ?? null),
    putPart: (id, index, content) => Promise.resolve(void pieces.set(`${id}:${index}`, content)),
    parts: (id, count) => Promise.resolve(Array.from({ length: count }, (_, i) => pieces.get(`${id}:${i}`) ?? null)),
    discard: (id, count) => {
      manifests.delete(id);
      for (let i = 0; i < count; i++) pieces.delete(`${id}:${i}`);
      return Promise.resolve();
    },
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
