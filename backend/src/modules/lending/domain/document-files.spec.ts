import { imageSize } from '#core/domain/uploads.js';
import { documentFileProblem } from './document-files.js';

/** A PNG's signature and IHDR chunk stating this size (enough for the header check). */
function png(width: number, height: number): Uint8Array {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new Uint8Array(bytes);
}

const segment = (marker: number, body: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), Buffer.from([(body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);

/** A JPEG: SOI, a JFIF segment, an EXIF segment holding a thumbnail with its own frame, then the frame stating this size. */
function jpeg(width: number, height: number, junk = false): Uint8Array {
  const frame = (w: number, h: number) =>
    segment(0xc0, Buffer.from([8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0]));
  const thumbnail = Buffer.concat([Buffer.from([0xff, 0xd8]), frame(160, 120), Buffer.from([0xff, 0xd9])]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
      segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), thumbnail])),
      ...(junk ? [Buffer.from([0x00, 0x13])] : []),
      frame(width, height),
      segment(0xda, Buffer.from([1, 1, 0, 0, 0x3f, 0])),
      Buffer.from([0xff, 0xd9]),
    ]),
  );
}

describe('a picture’s stated size', () => {
  it('is read from a PNG’s header and a JPEG’s frame, not from an embedded thumbnail', () => {
    expect(imageSize(png(4000, 3000))).toEqual({ width: 4000, height: 3000 });
    expect(imageSize(jpeg(4032, 3024))).toEqual({ width: 4032, height: 3024 });
    expect(imageSize(jpeg(4032, 3024, true))).toEqual({ width: 4032, height: 3024 });
  });

  it('is unknown for a damaged header', () => {
    expect(imageSize(png(10, 10).slice(0, 20))).toBeNull();
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(imageSize(new Uint8Array(Buffer.from('%PDF-1.4')))).toBeNull();
  });
});

describe('a picture sent as a document', () => {
  it('is taken up to 50 megapixels, as a phone’s high-resolution photo', () => {
    expect(documentFileProblem(png(8160, 6120))).toBeNull();
    expect(documentFileProblem(jpeg(4032, 3024))).toBeNull();
  });

  it('is refused when it would unpack into an enormous picture', () => {
    expect(documentFileProblem(png(100_000, 100_000))).toBe(
      'This picture is too large (100000 × 100000 pixels). Please send a smaller photo, of at most 50 megapixels.',
    );
    expect(documentFileProblem(jpeg(30_000, 100))).toMatch(/too large/);
    expect(documentFileProblem(png(8000, 8000))).toMatch(/too large/);
  });

  it('is refused when its header cannot be read', () => {
    expect(documentFileProblem(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(
      'This picture could not be read. Please send it again, or as a PDF.',
    );
    expect(documentFileProblem(png(0, 10))).toMatch(/could not be read/);
  });
});
