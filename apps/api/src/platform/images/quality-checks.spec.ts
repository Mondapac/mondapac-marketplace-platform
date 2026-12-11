import sharp from 'sharp';
import {
  assessQuality,
  DHASH_BAND_COUNT,
  DHASH_BAND_SPAN,
  DUPLICATE_MAX_DISTANCE,
  dhashBands,
  hammingDistance,
  isPlainFingerprint,
  type QualityFlag,
} from './quality-checks';

const noise = (width: number, height: number, seed = 1): Buffer => {
  const data = Buffer.alloc(width * height * 3);
  let state = seed;
  for (let i = 0; i < data.length; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    data[i] = 60 + (state % 140);
  }
  return data;
};
const jpeg = (raw: Buffer, width: number, height: number): Promise<Buffer> =>
  sharp(raw, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();

/** A white sheet with a dark rectangle of detailed texture at the given place. */
async function product(
  size: number,
  box: { left: number; top: number; width: number; height: number },
  background = '#ffffff',
): Promise<Buffer> {
  const texture = await sharp(noise(box.width, box.height), {
    raw: { width: box.width, height: box.height, channels: 3 },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 3, background } })
    .composite([{ input: texture, left: box.left, top: box.top }])
    .jpeg({ quality: 95 })
    .toBuffer();
}
const flagsOf = async (image: Buffer): Promise<readonly QualityFlag[]> => {
  const result = await assessQuality(image);
  if (!result.ok) throw new Error('unreadable');
  return result.value.flags;
};

describe('assessQuality (photo studio phase 1c)', () => {
  it('passes a sharp, well-lit product centred on white', async () => {
    const image = await product(1200, { left: 300, top: 300, width: 600, height: 600 });
    expect(await flagsOf(image)).toEqual([]);
  });

  it('warns about a small photo under 1000 px', async () => {
    const image = await product(800, { left: 200, top: 200, width: 400, height: 400 });
    expect(await flagsOf(image)).toContain('small');
  });

  it('flags a blurred photo', async () => {
    const sharpImage = await product(1200, { left: 300, top: 300, width: 600, height: 600 });
    const blurred = await sharp(sharpImage).blur(25).jpeg().toBuffer();
    expect(await flagsOf(blurred)).toContain('blurry');
  });

  it('flags a dark photo', async () => {
    const image = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: '#101010' },
    })
      .composite([
        {
          input: await sharp(noise(500, 500), { raw: { width: 500, height: 500, channels: 3 } })
            .modulate({ brightness: 0.3 })
            .png()
            .toBuffer(),
          left: 350,
          top: 350,
        },
      ])
      .jpeg()
      .toBuffer();
    expect(await flagsOf(image)).toContain('dark');
  });

  it('flags a burnt-out photo but not a normal white background', async () => {
    const burnt = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: '#fefefe' },
    })
      .jpeg()
      .toBuffer();
    expect(await flagsOf(burnt)).toContain('bright');
    const normal = await product(1200, { left: 300, top: 300, width: 600, height: 600 });
    expect(await flagsOf(normal)).not.toContain('bright');
  });

  it('flags a product cut by the frame, on a plain background', async () => {
    const cut = await product(1200, { left: 700, top: 300, width: 500, height: 600 });
    expect(await flagsOf(cut)).toContain('cut-off');
  });

  it('does not judge the frame on a busy background', async () => {
    const gradient = Buffer.alloc(1200 * 1200 * 3);
    for (let y = 0; y < 1200; y += 1) {
      for (let x = 0; x < 1200; x += 1)
        gradient.fill(20 + ((x + y) / 2400) * 200, (y * 1200 + x) * 3, (y * 1200 + x) * 3 + 3);
    }
    const busy = await jpeg(gradient, 1200, 1200);
    const result = await assessQuality(busy);
    if (!result.ok) throw new Error('unreadable');
    expect(result.value.flags).not.toContain('cut-off');
    expect(result.value.metrics.edgeCheck).toBe('skipped:busy-background');
  });

  it('gives the same fingerprint to a resized copy and a different one to another picture', async () => {
    const original = await product(1200, { left: 300, top: 300, width: 600, height: 600 });
    const copy = await sharp(original).resize(700).jpeg({ quality: 70 }).toBuffer();
    const other = await product(1200, { left: 100, top: 500, width: 900, height: 300 });
    const a = await assessQuality(original);
    const b = await assessQuality(copy);
    const c = await assessQuality(other);
    if (!a.ok || !b.ok || !c.ok) throw new Error('unreadable');
    expect(hammingDistance(a.value.dhash, b.value.dhash)).toBeLessThanOrEqual(
      DUPLICATE_MAX_DISTANCE,
    );
    expect(hammingDistance(a.value.dhash, c.value.dhash)).toBeGreaterThan(DUPLICATE_MAX_DISTANCE);
  });

  it('answers unreadable for bytes that are no picture', async () => {
    expect(await assessQuality(Buffer.from('nope'))).toEqual({
      ok: false,
      error: { code: 'quality.unreadable' },
    });
  });
});

describe('dhash', () => {
  const gradient = (horizontal: boolean) => {
    const size = 128;
    const data = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) {
        const v = horizontal
          ? 250 - Math.floor((x * 200) / size)
          : 250 - Math.floor((y * 200) / size);
        data.fill(v, (y * size + x) * 3, (y * size + x) * 3 + 3);
      }
    return jpeg(data, size, size);
  };

  it('has every bit set when each pixel is brighter than the one on its right', async () => {
    const result = await assessQuality(await gradient(true));
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.value.dhash]).toEqual(Array(8).fill(0xff));
  });

  it('has no bit set when nothing changes along a row', async () => {
    const result = await assessQuality(await gradient(false));
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.value.dhash]).toEqual(Array(8).fill(0));
  });
});

describe('dhashBands (photo studio 3e)', () => {
  const hash = (hex: string) => Buffer.from(hex, 'hex');

  it('cuts a fingerprint into five bands of 13, 13, 13, 13 and 12 bits, each with its own span', () => {
    // The same values the migration 20261211030000 computes in SQL for this fingerprint.
    expect(dhashBands(hash('0123456789abcdef'))).toEqual([36, 11541, 21444, 31420, 36335]);
    expect(DHASH_BAND_COUNT).toBe(DUPLICATE_MAX_DISTANCE + 1);
    for (const [band, value] of dhashBands(hash('0123456789abcdef')).entries()) {
      expect(Math.floor(value / DHASH_BAND_SPAN)).toBe(band);
    }
  });

  it('gives no band for a plain fingerprint and leaves out all-clear and all-set bands', () => {
    expect(isPlainFingerprint(hash('0000000000000000'))).toBe(true);
    expect(isPlainFingerprint(hash('ffffffffffffffff'))).toBe(true);
    expect(isPlainFingerprint(hash('00000000000000ff'))).toBe(false);
    expect(dhashBands(hash('0000000000000000'))).toEqual([]);
    expect(dhashBands(hash('000000000000007f'))).toEqual([]);
    // Bands 0 to 3 all clear; only band 4 (the last 12 bits) carries bits.
    expect(dhashBands(hash('0000000000000ff0'))).toEqual([4 * DHASH_BAND_SPAN + 0xff0]);
    // Band 0 all set (its 13 bits) is left out.
    expect(dhashBands(hash('fff8000000ff00ff')).every((v) => v >= DHASH_BAND_SPAN)).toBe(true);
  });

  it('two fingerprints within the duplicate distance share a band (pigeonhole)', () => {
    let state = 7;
    const next = () => (state = (state * 1103515245 + 12345) & 0x7fffffff);
    for (let round = 0; round < 500; round += 1) {
      const a = Buffer.alloc(8);
      for (let i = 0; i < 8; i += 1) a[i] = next() & 0xff;
      const b = Buffer.from(a);
      for (let flip = 0; flip < DUPLICATE_MAX_DISTANCE; flip += 1) {
        const bit = next() % 64;
        b[bit >> 3] = b[bit >> 3]! ^ (1 << (bit & 7));
      }
      if (hammingDistance(a, b) > DUPLICATE_MAX_DISTANCE || isPlainFingerprint(a)) continue;
      const shared = dhashBands(a).filter((value) => dhashBands(b).includes(value));
      // Unless every band they agree on is plain (all clear or all set), they share one.
      const agreeing = [0, 1, 2, 3, 4].filter((band) => {
        const mask = band === 4 ? 0xfff : 0x1fff;
        const shift = 51 - 13 * band;
        const of = (h: Buffer) =>
          Number((h.readBigUInt64BE(0) >> BigInt(band === 4 ? 0 : shift)) & BigInt(mask));
        return of(a) === of(b) && of(a) !== 0 && of(a) !== mask;
      });
      if (agreeing.length > 0) expect(shared.length).toBeGreaterThan(0);
    }
  });
});
