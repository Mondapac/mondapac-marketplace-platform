import { describe, expect, it } from 'vitest';
import { tileBackgroundOf } from '../src/storefront/tile-background.ts';

describe('tileBackgroundOf', () => {
  it('takes a six-digit hex and upper-cases it', () => {
    expect(tileBackgroundOf({ backgroundHex: '#faf7f2' })).toBe('#FAF7F2');
  });

  it('is null while the studio is off', () => {
    expect(tileBackgroundOf({ backgroundHex: null })).toBeNull();
  });

  it.each([
    undefined,
    null,
    'x',
    {},
    { backgroundHex: 5 },
    { backgroundHex: '#FFF' },
    { backgroundHex: 'red' },
    { backgroundHex: '#FFFFFF; background:url(x)' },
    { backgroundHex: 'url(javascript:1)' },
  ])('refuses a bad answer %#', (body) => {
    expect(tileBackgroundOf(body)).toBeNull();
  });
});
