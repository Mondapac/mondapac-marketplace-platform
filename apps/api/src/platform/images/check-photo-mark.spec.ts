import sharp from 'sharp';
import { checkableSignature, checkPhotoMark } from './check-photo-mark';
import { embedMark } from './invisible-mark';

const raw = (side: number, mark: number | null) => {
  const px = new Uint8Array(side * side * 3);
  for (let i = 0; i < px.length; i += 3) {
    const v = 90 + ((i / 3) % side) / 8;
    px[i] = v;
    px[i + 1] = v - 30;
    px[i + 2] = 200 - v / 2;
  }
  if (mark !== null) embedMark(px, side, side, mark);
  return sharp(px, { raw: { width: side, height: side, channels: 3 } });
};

describe('checkPhotoMark (photo studio 3g)', () => {
  it('reads the mark of a marked JPEG, PNG, WebP and AVIF at their own size', async () => {
    for (const encode of [
      (s: sharp.Sharp) => s.jpeg({ quality: 82 }),
      (s: sharp.Sharp) => s.png(),
      (s: sharp.Sharp) => s.webp({ quality: 80 }),
      (s: sharp.Sharp) => s.avif({ quality: 55, effort: 2 }),
    ]) {
      const read = await checkPhotoMark(await encode(raw(480, 0xabcdef01)).toBuffer());
      expect(read).toMatchObject({
        ok: true,
        value: { mark: 0xabcdef01, width: 480, height: 480 },
      });
    }
  }, 60_000);

  it('answers no mark for an unmarked picture', async () => {
    const read = await checkPhotoMark(await raw(480, null).jpeg().toBuffer());
    expect(read).toMatchObject({ ok: true, value: { mark: null } });
  });

  it('refuses a type it does not decode, and bytes that are not a picture', async () => {
    const gif = Buffer.from('R0lGODlhAQABAAAAACw=', 'base64');
    expect(checkableSignature(gif)).toBe(false);
    expect(await checkPhotoMark(gif)).toEqual({
      ok: false,
      error: { code: 'file.unsupported-type' },
    });
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 1)]);
    expect(await checkPhotoMark(broken)).toEqual({ ok: false, error: { code: 'file.unreadable' } });
  });

  it('refuses a picture larger than the biggest studio file (2048 x 2048)', async () => {
    const big = await sharp({
      create: { width: 2049, height: 2048, channels: 3, background: '#808080' },
    })
      .png({ compressionLevel: 1 })
      .toBuffer();
    expect(await checkPhotoMark(big)).toEqual({
      ok: false,
      error: { code: 'file.too-many-pixels' },
    });
  }, 30_000);

  it('reads a full 2048 x 2048 zoom file', async () => {
    const read = await checkPhotoMark(await raw(2048, 0x5eed).jpeg({ quality: 82 }).toBuffer());
    expect(read).toMatchObject({ ok: true, value: { mark: 0x5eed, width: 2048, height: 2048 } });
  }, 60_000);

  it('runs one check at a time: a second meanwhile is file.busy', async () => {
    const bytes = await raw(800, 7).jpeg().toBuffer();
    const [first, second] = await Promise.all([checkPhotoMark(bytes), checkPhotoMark(bytes)]);
    expect(first).toMatchObject({ ok: true, value: { mark: 7 } });
    expect(second).toEqual({ ok: false, error: { code: 'file.busy' } });
  }, 30_000);
});
