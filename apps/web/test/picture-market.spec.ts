import { describe, expect, it } from 'vitest';
import { carriesModulePictures, ownMarketPictures } from '../src/storefront/picture-market.ts';

const ID = '01990000-0000-7000-8000-0000000000aa';
const page = (market: string) => ({
  page: {
    slots: [
      {
        key: 'main',
        modules: [
          {
            module: 'banner',
            config: {
              image: {
                ref: ID,
                alt: 'x',
                desktopUrl: `/storefront/slide-images/${market}/${ID}/desktop`,
                mobileUrl: `/storefront/slide-images/${market}/${ID}/mobile`,
                popupUrl: `/storefront/slide-images/${market}/${ID}/popup`,
              },
            },
          },
        ],
      },
    ],
  },
});
const imageOf = (body: ReturnType<typeof page>) =>
  body.page.slots[0]!.modules[0]!.config.image as Record<string, unknown>;

describe('the Market of a module picture path', () => {
  it.each([
    ['AU', 'ZZ'],
    ['ZZ', 'AU'],
  ])('keeps the paths of Market %s and drops those of Market %s', (own, other) => {
    expect(imageOf(ownMarketPictures(page(own), own))['desktopUrl']).toBe(
      `/storefront/slide-images/${own}/${ID}/desktop`,
    );
    const foreign = imageOf(ownMarketPictures(page(other), own));
    expect(foreign['desktopUrl']).toBeUndefined();
    expect(foreign['mobileUrl']).toBeUndefined();
    expect(foreign['popupUrl']).toBeUndefined();
    expect(foreign['ref']).toBe(ID);
  });

  it('leaves other values and non-object answers alone', () => {
    expect(ownMarketPictures('text', 'AU')).toBe('text');
    expect(ownMarketPictures(null, 'AU')).toBeNull();
    expect(ownMarketPictures({ desktopUrl: '/elsewhere' }, 'AU')).toEqual({
      desktopUrl: '/elsewhere',
    });
  });

  it('reads only the routes that carry module pictures', () => {
    expect(carriesModulePictures('storefront/pages/home')).toBe(true);
    expect(carriesModulePictures('storefront/landing/ramadan')).toBe(true);
    expect(carriesModulePictures('search/page-preview')).toBe(true);
    expect(carriesModulePictures('catalog/categories')).toBe(false);
  });
});
