import { formatKeySuffix, splitImageVariant } from './image-variant';

describe('image variants', () => {
  it('reads a size alone as the JPEG and a known format after a dot as that format', () => {
    expect(splitImageVariant('large')).toEqual({ name: 'large', format: 'jpeg' });
    expect(splitImageVariant('large.webp')).toEqual({ name: 'large', format: 'webp' });
    expect(splitImageVariant('desktop-small.avif')).toEqual({
      name: 'desktop-small',
      format: 'avif',
    });
  });

  it('refuses any other text after a dot', () => {
    for (const raw of ['large.gif', 'large.', 'large.webp.avif', 'large.WEBP', 'large.jpeg']) {
      expect(splitImageVariant(raw)).toBeNull();
    }
  });

  it('keeps the key of a JPEG as it was and ends the others in a dash and their name', () => {
    expect(formatKeySuffix('jpeg')).toBe('');
    expect(formatKeySuffix('webp')).toBe('-webp');
    expect(formatKeySuffix('avif')).toBe('-avif');
  });
});
