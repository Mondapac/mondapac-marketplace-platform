import sharp from 'sharp';
import {
  maskBox,
  OPEN_GRAPH,
  retouchRgb,
  runStudio,
  STUDIO_SIZES,
  ZOOM_SIDE,
} from './studio-pipeline';
import { readMark } from './invisible-mark';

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
    // Four squares in three formats, and the JPEG link preview.
    expect(renditions).toHaveLength(STUDIO_SIZES.length * 3 + 1);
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
    expect(steps.map((s) => s.step)).toEqual([
      'decode',
      'retouch',
      'cutout',
      'shadow',
      'layout',
      'mark',
    ]);
    expect(steps.find((s) => s.step === 'cutout')?.outcome).toBe('skipped:engine-off');
    expect(steps.find((s) => s.step === 'mark')?.outcome).toBe('skipped:off');
  });

  it('hides the mark in every size, format and the link preview, on a 253 background (3g)', async () => {
    const mark = 0x8badf00d;
    const result = await runStudio(await warmPhoto(1800, 1200), {
      backgroundHex: '#FFFFFF',
      fillPercent: 85,
      retouchStrength: 50,
      mark,
    });
    if (!result.ok) throw new Error(result.error.code);
    const { renditions, steps } = result.value;
    // zoom, the four sizes and the link preview: six sizes marked.
    expect(steps.find((s) => s.step === 'mark')?.outcome).toBe('ok:invisible;sizes=6');
    expect(renditions.some((r) => r.size === 'zoom')).toBe(true);
    for (const rendition of renditions) {
      const { data, info } = await sharp(rendition.bytes)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([
        rendition.size,
        rendition.format,
        readMark(data, info.width, info.height).mark,
      ]).toEqual([rendition.size, rendition.format, mark]);
    }
    // The background is drawn at 253 (a pure 255 cannot carry the mark); it never reaches 255
    // by more than the mark's own small move.
    const thumb = renditions.find((r) => r.size === 'thumb' && r.format === 'jpeg')!;
    const { data } = await sharp(thumb.bytes).raw().toBuffer({ resolveWithObject: true });
    expect(Math.abs(data[0]! - 253)).toBeLessThanOrEqual(3);
  }, 60_000);

  it('adds the zoom size only for a photo with more detail than large, never enlarging it (3f)', async () => {
    const params = { backgroundHex: '#FFFFFF', fillPercent: 85, retouchStrength: 0 };
    const zoomOf = async (width: number, height: number) => {
      const result = await runStudio(await warmPhoto(width, height), params);
      if (!result.ok) throw new Error(result.error.code);
      return result.value.renditions.filter((r) => r.size === 'zoom');
    };
    // 1200 px fits large's 1360 px box: no zoom.
    expect(await zoomOf(1200, 800)).toEqual([]);
    // 1500 px: a square just big enough for the photo at 85 % (ceil(1500 / 0.85) = 1765).
    const mid = await zoomOf(1500, 1000);
    expect(mid.map((r) => [r.format, r.width, r.height])).toEqual([
      ['jpeg', 1765, 1765],
      ['webp', 1765, 1765],
      ['avif', 1765, 1765],
    ]);
    // A big master is capped at the zoom side; the photo fills 85 % of it, centred.
    const big = await zoomOf(3000, 2000);
    const jpeg = big.find((r) => r.format === 'jpeg')!;
    expect([jpeg.width, jpeg.height]).toEqual([ZOOM_SIDE, ZOOM_SIDE]);
    const { data, info } = await sharp(jpeg.bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    // The 3:2 photo is 1740 px wide in the 2048 square: x = 150 is background, x = 170 is photo.
    expect(at(150, 1024)).toBeGreaterThanOrEqual(250);
    expect(at(170, 1024)).toBeLessThan(250);
  });

  it('makes the 1200 x 630 link preview in JPEG only, the photo centred at the fill (3f)', async () => {
    const result = await runStudio(await warmPhoto(), {
      backgroundHex: '#FFFFFF',
      fillPercent: 85,
      retouchStrength: 0,
    });
    if (!result.ok) throw new Error(result.error.code);
    const og = result.value.renditions.filter((r) => r.size === 'og');
    expect(og.map((r) => [r.format, r.width, r.height])).toEqual([
      ['jpeg', OPEN_GRAPH.width, OPEN_GRAPH.height],
    ]);
    const meta = await sharp(og[0]!.bytes).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual([
      'jpeg',
      1200,
      630,
      undefined,
    ]);
    const { data, info } = await sharp(og[0]!.bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      [0, 1, 2].map((c) => data[(y * info.width + x) * info.channels + c]!);
    // The 3:2 photo is 535 px high (85 % of 630) and 803 px wide, centred: x = 190 is background,
    // x = 220 is photo; the top and bottom 40 px are background.
    expect(at(190, 315).every((v) => v >= 250)).toBe(true);
    expect(at(220, 315).some((v) => v < 250)).toBe(true);
    expect(at(600, 20).every((v) => v >= 250)).toBe(true);
    expect(at(600, 610).every((v) => v >= 250)).toBe(true);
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

describe('runStudio with a cutout engine', () => {
  const params = { backgroundHex: '#ffffff', fillPercent: 85, retouchStrength: 0 };
  const squareMask = (width: number, height: number, fraction: number) => {
    const data = new Uint8Array(width * height);
    const mx = Math.floor((width * (1 - fraction)) / 2);
    const my = Math.floor((height * (1 - fraction)) / 2);
    for (let y = my; y < height - my; y += 1)
      for (let x = mx; x < width - mx; x += 1) data[y * width + x] = 255;
    return { width, height, data };
  };
  const engine = (answer: (w: number, h: number) => unknown) => ({
    name: 'fake',
    version: 'v1',
    cutout: (_rgb: Uint8Array, w: number, h: number) => Promise.resolve(answer(w, h) as never),
  });
  const stepOf = (steps: readonly { step: string; outcome: string }[], name: string) =>
    steps.find((s) => s.step === name)?.outcome ?? '';

  it('cuts out, adds a shadow and puts the product on the background', async () => {
    const photo = await warmPhoto();
    const result = await runStudio(
      photo,
      params,
      engine((w, h) => ({ ok: true, value: squareMask(w, h, 0.4) })),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stepOf(result.value.steps, 'cutout')).toMatch(/^ok:fake@v1/);
    expect(stepOf(result.value.steps, 'shadow')).toMatch(/^ok:contact-shadow;box=\d+x\d+$/);
    const large = result.value.renditions.find((r) => r.size === 'large' && r.format === 'jpeg')!;
    const { data, info } = await sharp(large.bytes).raw().toBuffer({ resolveWithObject: true });
    // The corner is the pure background colour, not the warm tint of the original photo.
    expect(data[0]).toBeGreaterThan(250);
    expect(data[1]).toBeGreaterThan(250);
    expect(data[2]).toBeGreaterThan(250);
    expect(info.width).toBe(1600);
  });

  it('keeps the product opaque and its own colour, with no banding in the alpha (found by the 2e eval)', async () => {
    const photo = await warmPhoto();
    // The mask is exactly the red product of warmPhoto (x 400..800, y 250..550 of 1200 x 800).
    const mask = (w: number, h: number) => {
      const data = new Uint8Array(w * h);
      for (let y = 250; y < 550; y += 1) for (let x = 400; x < 800; x += 1) data[y * w + x] = 255;
      return { width: w, height: h, data };
    };
    const result = await runStudio(
      photo,
      params,
      engine((w, h) => ({ ok: true, value: mask(w, h) })),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const large = result.value.renditions.find((r) => r.size === 'large' && r.format === 'jpeg')!;
    const { data, info } = await sharp(large.bytes).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
    const centre = Math.floor(info.width / 2);
    const [r, g, b] = at(centre, centre);
    // Dark red like the product, not faded toward the white background.
    expect(r).toBeGreaterThan(90);
    expect(r).toBeLessThan(160);
    expect(g).toBeLessThan(70);
    expect(b).toBeLessThan(70);
    // Neighbouring rows inside the product do not alternate.
    for (let y = centre - 20; y < centre + 20; y += 1) {
      expect(Math.abs(at(centre, y)[1]! - at(centre, y + 1)[1]!)).toBeLessThan(12);
    }
  });

  it('draws a smooth soft shadow under the product, darker than the background', async () => {
    const photo = await warmPhoto();
    const mask = (w: number, h: number) => {
      const data = new Uint8Array(w * h);
      for (let y = 250; y < 550; y += 1) for (let x = 400; x < 800; x += 1) data[y * w + x] = 255;
      return { width: w, height: h, data };
    };
    const result = await runStudio(
      photo,
      params,
      engine((w, h) => ({ ok: true, value: mask(w, h) })),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const large = result.value.renditions.find((r) => r.size === 'large' && r.format === 'jpeg')!;
    const { data, info } = await sharp(large.bytes).raw().toBuffer({ resolveWithObject: true });
    const green = (x: number, y: number) => data[(y * info.width + x) * info.channels + 1]!;
    const centre = Math.floor(info.width / 2);
    let bottom = info.height - 1;
    while (bottom > 0 && green(centre, bottom) > 70) bottom -= 1; // last product row
    const below = Array.from({ length: 12 }, (_, i) => green(centre, bottom + 3 + i));
    // Darker than the plain background in a corner, and no alternating rows.
    expect(Math.min(...below)).toBeLessThan(green(2, 2) - 4);
    for (let i = 1; i < below.length; i += 1) {
      expect(Math.abs(below[i]! - below[i - 1]!)).toBeLessThan(12);
    }
  });

  it.each([
    ['an error answer', () => ({ ok: false, error: { code: 'cutout.timeout' } }), 'cutout.timeout'],
    ['a mask of the wrong size', () => ({ ok: true, value: squareMask(10, 10, 0.5) }), 'mask-size'],
    [
      'an empty mask',
      (w: number, h: number) => ({ ok: true, value: squareMask(w, h, 0) }),
      'mask-implausible',
    ],
    [
      'a full mask',
      (w: number, h: number) => ({ ok: true, value: squareMask(w, h, 1) }),
      'mask-implausible',
    ],
  ])('keeps the photo as it is on %s', async (_label, answer, expected) => {
    const result = await runStudio(await warmPhoto(), params, engine(answer));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stepOf(result.value.steps, 'cutout')).toContain(expected);
    expect(stepOf(result.value.steps, 'shadow')).toBe('skipped:no-mask');
    expect(result.value.renditions.length).toBeGreaterThan(0);
  });

  it('keeps the photo when the engine throws', async () => {
    const result = await runStudio(await warmPhoto(), params, {
      name: 'fake',
      version: 'v1',
      cutout: () => Promise.reject(new Error('boom')),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(stepOf(result.value.steps, 'cutout')).toBe('skipped:engine-error');
  });
});

describe('runStudio cutout details', () => {
  const params = { backgroundHex: '#ffffff', fillPercent: 85, retouchStrength: 0 };

  it('passes an abort signal to the engine', async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    await runStudio(
      await warmPhoto(),
      params,
      {
        name: 'fake',
        version: 'v1',
        cutout: (_rgb, _w, _h, signal) => {
          seen = signal;
          return Promise.reject(new Error('stop'));
        },
      },
      controller.signal,
    );
    expect(seen).toBe(controller.signal);
  });

  it('keeps the photo when the engine answers a wrong shape', async () => {
    const result = await runStudio(await warmPhoto(), params, {
      name: 'fake',
      version: 'v1',
      cutout: () => Promise.resolve({ ok: true, value: undefined } as never),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.steps.find((s) => s.step === 'cutout')?.outcome).toContain('skipped');
    }
  });

  it('boxes the product with room for the shadow', () => {
    const data = new Uint8Array(100 * 100);
    for (let y = 40; y < 60; y += 1) for (let x = 30; x < 70; x += 1) data[y * 100 + x] = 255;
    const box = maskBox({ width: 100, height: 100, data });
    expect(box.left).toBeLessThan(30);
    expect(box.left + box.width).toBeGreaterThan(70);
    expect(box.top + box.height).toBeGreaterThan(60);
    expect(box.width).toBeLessThan(100);
  });
});
