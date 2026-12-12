// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Picture } from '../src/storefront/picture.tsx';
import { BannerPicture, LogoPicture } from '../src/seller/store-picture.tsx';

const SOURCES = [
  { type: 'image/avif', srcSet: '/s/x/images/i/large.avif' },
  { type: 'image/webp', srcSet: '/s/x/images/i/large.webp' },
] as const;

describe('an uploaded picture', () => {
  it('puts AVIF and WebP sources ahead of the JPEG img, which keeps its src and attributes', () => {
    const { container } = render(
      <Picture
        set={{ srcSet: '/a 960w, /b 1920w', sizes: '100vw', sources: SOURCES }}
        src="/b"
        alt="Dates"
        className="slide-img"
      />,
    );
    const types = [...container.querySelectorAll('picture > source')].map((s) =>
      s.getAttribute('type'),
    );
    expect(types).toEqual(['image/avif', 'image/webp']);
    const sources = container.querySelectorAll('source');
    expect(sources[0]?.getAttribute('sizes')).toBe('100vw');
    const img = container.querySelector('picture > img');
    expect(img?.getAttribute('src')).toBe('/b');
    expect(img?.getAttribute('srcset')).toBe('/a 960w, /b 1920w');
    expect(img?.getAttribute('alt')).toBe('Dates');
    expect(img?.className).toBe('slide-img');
  });

  it('is the plain img without a set, or with none of the newer formats', () => {
    const plain = render(<Picture src="/placeholders/bread.jpg" alt="" />).container;
    expect(plain.querySelector('picture')).toBeNull();
    expect(plain.querySelector('img')?.getAttribute('src')).toBe('/placeholders/bread.jpg');
    const empty = render(<Picture set={{ sources: [] }} src="/x" alt="" />).container;
    expect(empty.querySelector('picture')).toBeNull();
  });

  it('gives a store logo and banner their newer formats at the same size', () => {
    const image = {
      src: '/s/x/images/i/large',
      width: 512,
      height: 512,
      sources: SOURCES,
    };
    const logo = render(<LogoPicture image={image} fallback={null} />).container;
    expect(logo.querySelectorAll('picture source').length).toBe(2);
    expect(logo.querySelector('img')?.getAttribute('width')).toBe('512');
    const banner = render(<BannerPicture image={image} />).container;
    expect(banner.querySelector('picture > img')?.getAttribute('src')).toBe('/s/x/images/i/large');
    // A picture without the formats (the sample stores) is the img it always was.
    const bare = render(<BannerPicture image={{ ...image, sources: undefined }} />).container;
    expect(bare.querySelector('picture')).toBeNull();
  });
});
