import sharp from 'sharp';
import {
  canCarryMark,
  embedMark,
  MARK_MAX,
  MARK_MAX_BACKGROUND,
  markCrc,
  readMark,
} from './invisible-mark';

/** A product-like picture: a 253 background, a dark textured product and a soft gradient. */
function picture(side: number): Uint8Array {
  const px = new Uint8Array(side * side * 3);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const i = (y * side + x) * 3;
      const inside = x > side * 0.25 && x < side * 0.75 && y > side * 0.2 && y < side * 0.8;
      if (inside) {
        // A label with stripes and a gradient, so blocks are not all flat.
        const stripe = (Math.floor(y / 6) % 2) * 40;
        px[i] = 120 + stripe + Math.round((x / side) * 60);
        px[i + 1] = 40 + stripe;
        px[i + 2] = 30 + Math.round((y / side) * 50);
      } else {
        px[i] = MARK_MAX_BACKGROUND;
        px[i + 1] = MARK_MAX_BACKGROUND;
        px[i + 2] = MARK_MAX_BACKGROUND;
      }
    }
  }
  return px;
}

async function decoded(bytes: Buffer): Promise<{ data: Uint8Array; w: number; h: number }> {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

describe('invisible mark (photo studio 3g)', () => {
  it('computes CRC-16/CCITT-FALSE of the four bytes, big-endian', () => {
    // The bytes of "1234" (0x31323334): 0x5349 (the same parameters give 0x29B1 for "123456789").
    expect(markCrc(0x31323334)).toBe(0x5349);
  });

  it('reads back the mark it hid, from the raw pixels', () => {
    const px = picture(480);
    expect(embedMark(px, 480, 480, 0x12345678)).toBe(true);
    expect(readMark(px, 480, 480)).toMatchObject({ mark: 0x12345678 });
    expect(readMark(px, 480, 480).clarity).toBeGreaterThan(0.6);
  });

  it.each([
    ['jpeg', (s: sharp.Sharp) => s.jpeg({ quality: 82 })],
    ['webp', (s: sharp.Sharp) => s.webp({ quality: 80 })],
    ['avif', (s: sharp.Sharp) => s.avif({ quality: 55, effort: 2 })],
    ['jpeg re-saved at 60', (s: sharp.Sharp) => s.jpeg({ quality: 60 })],
  ] as const)('survives the %s encoding at 240 and 800 px', async (_name, encode) => {
    for (const side of [240, 800]) {
      const px = picture(side);
      embedMark(px, side, side, MARK_MAX);
      const bytes = await encode(
        sharp(px, { raw: { width: side, height: side, channels: 3 } }),
      ).toBuffer();
      const { data, w, h } = await decoded(bytes);
      expect(readMark(data, w, h).mark).toBe(MARK_MAX);
    }
  });

  it('reads no mark from an unmarked picture, and says the votes do not agree', () => {
    const reading = readMark(picture(800), 800, 800);
    expect(reading.mark).toBeNull();
    expect(reading.clarity).toBeLessThan(0.2);
  });

  it('does not read a resized copy (the difference hash finds those)', async () => {
    const px = picture(800);
    embedMark(px, 800, 800, 77);
    const smaller = await sharp(px, { raw: { width: 800, height: 800, channels: 3 } })
      .resize(600, 600)
      .raw()
      .toBuffer();
    expect(readMark(smaller, 600, 600).mark).toBeNull();
  });

  it('keeps the change small: at most 4 levels a channel, the colour kept', () => {
    const px = picture(480);
    const before = Uint8Array.from(px);
    embedMark(px, 480, 480, 0xdeadbeef);
    let largest = 0;
    for (let i = 0; i < px.length; i += 3) {
      const moves = [0, 1, 2].map((c) => px[i + c]! - before[i + c]!);
      largest = Math.max(largest, ...moves.map(Math.abs));
      // Brightness only: the three channels move together (up to clipping and rounding).
      if (before[i]! > 5 && before[i]! < 250)
        expect(Math.abs(moves[0]! - moves[1]!)).toBeLessThanOrEqual(1);
    }
    expect(largest).toBeLessThanOrEqual(4);
  });

  it('refuses a picture too small to carry it and a number that is not 32-bit', () => {
    expect(canCarryMark(100, 100)).toBe(false);
    expect(canCarryMark(240, 240)).toBe(true);
    const tiny = new Uint8Array(100 * 100 * 3);
    expect(embedMark(tiny, 100, 100, 1)).toBe(false);
    expect(readMark(tiny, 100, 100)).toEqual({ mark: null, clarity: 0 });
    const px = picture(240);
    const before = Uint8Array.from(px);
    expect(embedMark(px, 240, 240, -1)).toBe(false);
    expect(embedMark(px, 240, 240, MARK_MAX + 1)).toBe(false);
    expect(embedMark(px, 240, 240, 1.5)).toBe(false);
    expect(px).toEqual(before);
  });
});
