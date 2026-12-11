import { describe, expect, it } from 'vitest';
import { looksLikeHeic, namedHeic, sniffedHeic } from './photo-heic.ts';

const bytes = (brand: string, kind = 'ftyp') =>
  new Uint8Array([
    0,
    0,
    0,
    24,
    ...[...kind].map((c) => c.charCodeAt(0)),
    ...[...brand].map((c) => c.charCodeAt(0)),
    0,
    0,
    0,
    0,
  ]);
const named = (name: string, type: string, data: Uint8Array<ArrayBuffer> = new Uint8Array(20)) =>
  new File([data], name, { type });

describe('HEIC detection (photo studio 4d)', () => {
  it('knows a HEIC by its declared type or its ending, in any case', () => {
    expect(namedHeic(named('a.jpg', 'image/heic'))).toBe(true);
    expect(namedHeic(named('IMG_0001.HEIC', ''))).toBe(true);
    expect(namedHeic(named('b.heif', ''))).toBe(true);
    expect(namedHeic(named('a.jpg', 'image/jpeg'))).toBe(false);
  });

  it('knows a HEIC by its first bytes when it is called something else', async () => {
    expect(await sniffedHeic(named('photo', '', bytes('heic')))).toBe(true);
    expect(await sniffedHeic(named('photo', '', bytes('mif1')))).toBe(true);
    // AVIF is a different brand and the browsers open it.
    expect(await sniffedHeic(named('photo', '', bytes('avif')))).toBe(false);
    expect(await sniffedHeic(named('photo', '', bytes('heic', 'abcd')))).toBe(false);
    expect(await sniffedHeic(named('photo', '', new Uint8Array(4)))).toBe(false);
  });

  it('combines both', async () => {
    expect(await looksLikeHeic(named('x.heic', ''))).toBe(true);
    expect(await looksLikeHeic(named('x', '', bytes('heix')))).toBe(true);
    expect(await looksLikeHeic(named('x.jpg', 'image/jpeg'))).toBe(false);
  });
});
