import type { CallContext } from '@mondapac/shared-kernel';
import type { Placements } from '../domain/placements';
import { libraryImagesOf, moduleImageProblems, withLibraryPaths } from './module-images';
import type { StorefrontDependencies } from './storefront-dependencies';

const A = '01990000-0000-7000-8000-0000000000a1';
const B = '01990000-0000-7000-8000-0000000000b2';
const context = { market: { marketId: 'AU' } } as unknown as CallContext;
const depsWith = (known: Record<string, boolean>) =>
  ({
    slideImages: {
      existing: (_market: unknown, ids: readonly string[]) =>
        Promise.resolve(
          new Map(
            ids
              .filter((id) => known[id] !== undefined)
              .map((id) => [id, { hasMobile: known[id]! }]),
          ),
        ),
    },
  }) as unknown as StorefrontDependencies;
const placement = (id: string, config: Record<string, unknown>) => ({
  id,
  module: 'banner' as const,
  enabled: true,
  config,
  revision: 1,
});

describe('module pictures from the library', () => {
  it('finds a library picture anywhere in a module config and ignores ready-made keys', () => {
    expect(
      libraryImagesOf({
        title: 'T',
        image: { ref: A, alt: 'a' },
        items: [{ image: { ref: 'hero-1', alt: 'x' } }, { image: { ref: B, alt: 'b' } }],
      }),
    ).toEqual([
      { path: 'config.image.ref', id: A },
      { path: 'config.items[1].image.ref', id: B },
    ]);
  });

  it('refuses a picture that is not in this Market, only for a module that changed', async () => {
    const before: Placements = {
      main: [placement('p1', { title: 'Old', image: { ref: B, alt: 'b' } })],
    };
    const after: Placements = {
      main: [
        placement('p1', { title: 'Old', image: { ref: B, alt: 'b' } }),
        placement('p2', { title: 'New', image: { ref: A, alt: 'a' } }),
      ],
    };
    expect(await moduleImageProblems(depsWith({}), context, after, before)).toEqual([
      { path: 'main[1].config.image.ref', code: 'not-found' },
    ]);
    expect(await moduleImageProblems(depsWith({ [A]: false }), context, after, before)).toEqual([]);
  });

  it('adds the public paths of a picture, and the phone ones when it has them', async () => {
    const slots = [
      {
        key: 'main',
        kind: 'modules' as const,
        width: 'full' as const,
        modules: [
          {
            id: 'p1',
            module: 'banner' as const,
            config: { title: 'T', image: { ref: A, alt: 'a' } },
          },
          {
            id: 'p2',
            module: 'banner' as const,
            config: { title: 'U', image: { ref: B, alt: 'b' } },
          },
        ],
      },
    ];
    const served = await withLibraryPaths(depsWith({ [A]: true, [B]: false }), context, slots);
    const first = served[0]!.modules[0]!.config.image as Record<string, string>;
    const second = served[0]!.modules[1]!.config.image as Record<string, string>;
    expect(first.desktopUrl).toBe(`/storefront/slide-images/AU/${A}/desktop`);
    expect(first.mobileUrl).toBe(`/storefront/slide-images/AU/${A}/mobile`);
    expect(second.desktopSmallUrl).toBe(`/storefront/slide-images/AU/${B}/desktop-small`);
    expect(second.mobileUrl).toBeUndefined();
  });

  it('leaves a missing picture as its bare id', async () => {
    const slots = [
      {
        key: 'main',
        kind: 'modules' as const,
        width: 'full' as const,
        modules: [{ id: 'p1', module: 'banner' as const, config: { image: { ref: A, alt: 'a' } } }],
      },
    ];
    const served = await withLibraryPaths(depsWith({}), context, slots);
    expect(served[0]!.modules[0]!.config.image).toEqual({ ref: A, alt: 'a' });
  });
});
