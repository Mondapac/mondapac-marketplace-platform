import { describe, expect, it } from 'vitest';
import {
  categoryIdOfSlug,
  inPageOrder,
  showcaseIdsInSlots,
} from '../src/storefront/page-showcase-source.ts';
import type { ShowcaseView } from '../src/storefront/types.ts';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

const page = {
  kind: 'page',
  page: {
    slots: [
      { key: 'top', modules: [{ module: 'showcase', config: { showcaseId: A } }] },
      { key: 'listing', modules: [] },
      {
        key: 'bottom',
        modules: [
          { module: 'text-block', config: {} },
          { module: 'showcase', config: { showcaseId: B } },
          { module: 'showcase', config: { showcaseId: A } },
        ],
      },
    ],
  },
};

const view = (id: string) => ({ id }) as unknown as ShowcaseView;

describe('showcaseIdsInSlots', () => {
  it('takes showcase modules of the named slots only, in the order asked', () => {
    expect(showcaseIdsInSlots(page, ['top'])).toEqual([A]);
    expect(showcaseIdsInSlots(page, ['bottom'])).toEqual([B, A]);
    expect(showcaseIdsInSlots(page, ['top', 'bottom'])).toEqual([A, B]);
  });

  it('ignores a page that is not a page, a missing slot and a bad id', () => {
    expect(showcaseIdsInSlots({ kind: 'redirect' }, ['top'])).toEqual([]);
    expect(showcaseIdsInSlots(page, ['no-results'])).toEqual([]);
    const bad = {
      kind: 'page',
      page: {
        slots: [{ key: 'top', modules: [{ module: 'showcase', config: { showcaseId: 'x' } }] }],
      },
    };
    expect(showcaseIdsInSlots(bad, ['top'])).toEqual([]);
  });
});

describe('inPageOrder', () => {
  it('follows the page order, leaves no gap for a missing showcase and caps the count', () => {
    const views = [view(C), view(B), view(A)];
    expect(inPageOrder([A, B], views).map((v) => v.id)).toEqual([A, B]);
    expect(inPageOrder([A, 'missing', B], views).map((v) => v.id)).toEqual([A, B]);
    expect(inPageOrder([A, B], views, 1).map((v) => v.id)).toEqual([A]);
  });
});

describe('categoryIdOfSlug', () => {
  it('finds the id of a live category by its slug', () => {
    const tree = {
      categories: [
        { id: A, slug: 'meat' },
        { id: B, slug: 'dairy' },
      ],
    };
    expect(categoryIdOfSlug(tree, 'dairy')).toBe(B);
    expect(categoryIdOfSlug(tree, 'nope')).toBeUndefined();
    expect(categoryIdOfSlug(null, 'meat')).toBeUndefined();
  });
});
