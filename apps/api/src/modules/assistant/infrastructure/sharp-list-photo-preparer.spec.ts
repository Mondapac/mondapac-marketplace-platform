import sharp from 'sharp';
import { SharpListPhotoPreparer } from './sharp-list-photo-preparer';

// The list photo preparer on the real pipeline: only pixels go on, as one JPEG of at most 1568 px,
// with no metadata of the upload; anything that is not a photo is refused before any model call.

const photo = (width: number, height: number, format: 'jpeg' | 'png' | 'webp' = 'jpeg') =>
  sharp({ create: { width, height, channels: 3, background: { r: 250, g: 248, b: 240 } } })
    .withExif({ IFD0: { Copyright: 'buyer-canary', Artist: 'buyer-canary' } })
    .toFormat(format)
    .toBuffer();

describe('SharpListPhotoPreparer', () => {
  const preparer = new SharpListPhotoPreparer();

  it('writes a large photo again as a JPEG of at most 1568 px without its metadata', async () => {
    const prepared = await preparer.prepare(await photo(3000, 2000));
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    const meta = await sharp(prepared.value).metadata();
    expect(meta.format).toBe('jpeg');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(1568);
    expect(meta.exif).toBeUndefined();
    expect(prepared.value.includes(Buffer.from('buyer-canary'))).toBe(false);
  });

  it('takes PNG and WebP and never enlarges a small photo', async () => {
    for (const format of ['png', 'webp'] as const) {
      const prepared = await preparer.prepare(await photo(800, 600, format));
      expect(prepared.ok).toBe(true);
      if (prepared.ok) expect((await sharp(prepared.value).metadata()).width).toBe(800);
    }
  });

  it('refuses a photo too small to read, and anything that is not a photo', async () => {
    expect(await preparer.prepare(await photo(200, 150))).toEqual({
      ok: false,
      error: 'file.too-small',
    });
    expect(await preparer.prepare(Buffer.from('%PDF-1.7 not a photo'))).toEqual({
      ok: false,
      error: 'file.unsupported-type',
    });
    expect(await preparer.prepare(Buffer.alloc(0))).toEqual({
      ok: false,
      error: 'file.unreadable',
    });
  });
});
