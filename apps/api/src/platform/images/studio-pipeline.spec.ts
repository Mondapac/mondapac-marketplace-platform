import sharp from 'sharp';
import { retouchRgb, runStudio, STUDIO_SIZES } from './studio-pipeline';

/** A warm-lit product photo: a yellow-tinted off-white background and a red, dark-ish product. */
async function warmPhoto(width = 1200, height = 800): Promise<Buffer> {
  const background = { r: 225, g: 205, b: 150 };
  const product = Buffer.alloc(400 * 300 * 3);
  for (let i = 0; i < 400 * 300; i += 1) {
    product[i * 3] = 120;
    product[i * 3 + 1] = 30;
    product[i * 3 + 2] = 30;
  }
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([
      {
        input: product,
        raw: { width: 400, height: 300, channels: 3 },
        left: 400,
        top: 250,
      },
    ])
    .jpeg({ quality: 95 })
    .toBuffer();
}

const saturationOf = (r: number, g: number, b: number): number => {
  const high = Math.max(r, g, b);
  return high === 0 ? 0 : (high - Math.min(r, g, b)) / high;
};

describe('retouchRgb', () => {
  const frame = (r: number, g: number, b: number, size = 50): Uint8Array => {
    const px = new Uint8Array(size * size * 3);
    for (let i = 0; i < size * size; i += 1) {
      px[i * 3] = r;
      px[i * 3 + 1] = g;
      px[i * 3 + 2] = b;
    }
    return px;
  };

  it('does nothing at strength 0', () => {
    const px = frame(225, 205, 150);
    const before = Uint8Array.from(px);
    expect(retouchRgb(px, 50, 50, 0)).toEqual([{ step: 'retouch', outcome: 'skipped:strength-0' }]);
    expect(px).toEqual(before);
  });

  it('moves a warm background toward neutral, by a capped gain', () => {
    const px = frame(225, 205, 150);
    retouchRgb(px, 50, 50, 100);
    const [r, g, b] = [px[0]!, px[1]!, px[2]!];
    expect(saturationOf(r, g, b)).toBeLessThan(saturationOf(225, 205, 150));
    // The blue channel gains at most 15 % before the tone curve.
    expect(b).toBeLessThanOrEqual(Math.round(150 * 1.15 * 1.35) + 1);
  });

  it('leaves a strongly coloured border alone (not a neutral background)', () => {
    const px = frame(200, 40, 40);
    const log = retouchRgb(px, 50, 50, 100);
    expect(log[0]).toEqual({
      step: 'white-balance',
      outcome: 'skipped:background-not-neutral',
    });
  });

  it('never raises the saturation of a pixel (the ACL rule)', () => {
    const size = 60;
    const px = new Uint8Array(size * size * 3);
    for (let i = 0; i < size * size; i += 1) {
      const t = i / (size * size);
      px[i * 3] = 60 + 150 * t;
      px[i * 3 + 1] = 40 + 120 * t;
      px[i * 3 + 2] = 30 + 90 * t;
    }
    const before = Uint8Array.from(px);
    retouchRgb(px, size, size, 100);
    for (let i = 0; i < size * size; i += 1) {
      const was = saturationOf(before[i * 3]!, before[i * 3 + 1]!, before[i * 3 + 2]!);
      const now = saturationOf(px[i * 3]!, px[i * 3 + 1]!, px[i * 3 + 2]!);
      expect(now).toBeLessThanOrEqual(was + 0.04);
    }
  });
});

describe('runStudio', () => {
  it('makes four square sizes in three formats, product centred at the fill, on the background', async () => {
    const result = await runStudio(await warmPhoto(), {
      backgroundHex: '#FFFFFF',
      fillPercent: 85,
      retouchStrength: 50,
    });
    if (!result.ok) throw new Error(result.error.code);
    const { renditions, steps } = result.value;
    expect(renditions).toHaveLength(STUDIO_SIZES.length * 3);
    for (const { name, side } of STUDIO_SIZES) {
      for (const format of ['jpeg', 'webp', 'avif'] as const) {
        const one = renditions.find((r) => r.size === name && r.format === format);
        expect(one).toBeDefined();
        expect([one?.width, one?.height]).toEqual([side, side]);
        const meta = await sharp(one!.bytes).metadata();
        expect(meta.format).toBe(format === 'avif' ? 'heif' : format);
        expect(meta.exif).toBeUndefined();
      }
    }
    // The corner is the background colour (pure white), the middle is the photo.
    const card = renditions.find((r) => r.size === 'card' && r.format === 'jpeg')!;
    const { data, info } = await sharp(card.bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]!);
    expect(at(2, 2).every((v) => v >= 250)).toBe(true);
    expect(at(240, 240).some((v) => v < 250)).toBe(true);
    // 85 % fill: the photo (3:2) is 408 px wide in the 480 box, centred; x = 20 is background.
    expect(at(10, 240).every((v) => v >= 250)).toBe(true);
    expect(at(40, 240).some((v) => v < 250)).toBe(true);
    expect(steps.map((s) => s.step)).toEqual(['decode', 'retouch', 'cutout', 'shadow', 'layout']);
    expect(steps.find((s) => s.step === 'cutout')?.outcome).toBe('skipped:engine-off');
  });

  it('never enlarges a small photo past its own size', async () => {
    const small = await sharp({
      create: { width: 300, height: 200, channels: 3, background: '#aa8844' },
    })
      .jpeg()
      .toBuffer();
    const result = await runStudio(small, {
      backgroundHex: '#FFFFFF',
      fillPercent: 85,
      retouchStrength: 0,
    });
    if (!result.ok) throw new Error(result.error.code);
    const large = result.value.renditions.find((r) => r.size === 'large' && r.format === 'jpeg')!;
    const { data, info } = await sharp(large.bytes).raw().toBuffer({ resolveWithObject: true });
    // 300 px of photo in a 1600 square: x = 400 is still background, x = 800 is photo.
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    expect(at(400, 800)).toBeGreaterThanOrEqual(250);
    expect(at(800, 800)).toBeLessThan(250);
  });

  it('refuses bytes that are not an image', async () => {
    const result = await runStudio(Buffer.from('not an image'), {
      backgroundHex: '#FFFFFF',
      fillPercent: 85,
      retouchStrength: 50,
    });
    expect(result.ok).toBe(false);
  });
});
