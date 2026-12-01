// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { ApiFailure, mockApi } from '@/testing/render';
import { bytesToBase64, sendInPieces } from './send-in-pieces';

const START = 'POST /api/app/uploads';
const PARTS = 'POST /api/app/uploads/u-1/parts';
const started = { uploadId: 'u-1', partBytes: 4, parts: 3, expiresAt: '2026-12-01T10:30:00Z' };
const file = () => new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], 'National ID.pdf');

describe('a file sent in pieces', () => {
  it('announces the file, then sends each piece in order, reporting progress', async () => {
    const api = mockApi({ [START]: started, [PARTS]: { index: 0, parts: 3 } });
    const progress: number[] = [];
    expect(await sendInPieces(file(), (f) => progress.push(f))).toBe('u-1');

    const start = api.calls.find((c) => c.path === '/api/app/uploads')!.body as Record<
      string,
      unknown
    >;
    expect(start).toMatchObject({ fileName: 'National ID.pdf', size: 10 });
    expect(start.sha256 === null || /^[0-9a-f]{64}$/.test(String(start.sha256))).toBe(true);
    expect(
      api.calls.filter((c) => c.path === '/api/app/uploads/u-1/parts').map((c) => c.body),
    ).toEqual([
      { index: 0, content: bytesToBase64(new Uint8Array([1, 2, 3, 4])) },
      { index: 1, content: bytesToBase64(new Uint8Array([5, 6, 7, 8])) },
      { index: 2, content: bytesToBase64(new Uint8Array([9, 10])) },
    ]);
    expect(progress).toEqual([0, 1 / 3, 2 / 3, 1]);
  });

  it('sends a piece again when the connection drops, but not one the server refused', async () => {
    let failures = 1;
    const api = mockApi({
      [START]: started,
      [PARTS]: () =>
        failures-- > 0 ? new ApiFailure(503, 'SERVICE_UNAVAILABLE') : { index: 0, parts: 3 },
    });
    await sendInPieces(file());
    expect(api.calls.filter((c) => c.path.endsWith('/parts'))).toHaveLength(4);

    mockApi({
      [START]: started,
      [PARTS]: new ApiFailure(400, 'BAD_REQUEST', 'This piece should hold 4 bytes.'),
    });
    await expect(sendInPieces(file())).rejects.toMatchObject({ status: 400 });
  });
});
