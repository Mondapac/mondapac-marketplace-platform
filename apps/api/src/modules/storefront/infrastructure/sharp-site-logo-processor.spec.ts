import sharp from 'sharp';
import { SharpSiteLogoProcessor } from './sharp-site-logo-processor';

// The real pipeline on real pictures: transparency stays, the shapes are right.

const processor = new SharpSiteLogoProcessor();

/** A PNG with a transparent background and one red block. */
const png = (width: number, height: number): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([
      {
        input: {
          create: {
            width: 20,
            height: 20,
            channels: 4,
            background: { r: 255, g: 0, b: 0, alpha: 1 },
          },
        },
        left: 5,
        top: 5,
      },
    ])
    .png()
    .toBuffer();

describe('SharpSiteLogoProcessor', () => {
  it('writes both heights in PNG, WebP and AVIF and keeps the transparent background', async () => {
    const result = await processor.process('main', await png(480, 120));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((r) => `${r.size}.${r.format}`).sort()).toEqual([
      'h40.avif',
      'h40.png',
      'h40.webp',
      'h80.avif',
      'h80.png',
      'h80.webp',
    ]);
    const big = result.value.find((r) => r.size === 'h80' && r.format === 'png');
    expect(big).toMatchObject({ width: 320, height: 80 });
    const corner = await sharp(big?.bytes).ensureAlpha().raw().toBuffer();
    // The last pixel is far from the red block: still fully transparent.
    expect(corner[corner.length - 1]).toBe(0);
    for (const rendition of result.value.filter((r) => r.format === 'webp')) {
      expect((await sharp(rendition.bytes).metadata()).hasAlpha).toBe(true);
    }
  });

  it('makes the mark a square cropped from the centre', async () => {
    const result = await processor.process('mark', await png(300, 150));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sizes = result.value.filter((r) => r.format === 'png').map((r) => [r.width, r.height]);
    expect(sizes).toEqual([
      [64, 64],
      [32, 32],
    ]);
  });

  it('never enlarges: the least upload still gives both heights', async () => {
    const result = await processor.process('main', await png(120, 120));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const heights = result.value.filter((r) => r.format === 'png').map((r) => r.height);
    expect(heights).toEqual([80, 40]);
  });

  it('refuses a logo that is too small, too wide, not a picture or too large', async () => {
    expect(await processor.process('main', await png(300, 100))).toEqual({
      ok: false,
      error: { code: 'file.too-small' },
    });
    expect(await processor.process('mark', await png(300, 100))).toEqual({
      ok: false,
      error: { code: 'file.too-small' },
    });
    expect(await processor.process('main', await png(1200, 120))).toEqual({
      ok: false,
      error: { code: 'file.bad-shape' },
    });
    expect(
      await processor.process('main', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    ).toEqual({ ok: false, error: { code: 'file.unsupported-type' } });
    expect(await processor.process('main', Buffer.alloc(2 * 1024 * 1024 + 1))).toEqual({
      ok: false,
      error: { code: 'file.too-large' },
    });
  });
});
