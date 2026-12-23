import {
  categoryAddress,
  countSiteCategories,
  countSiteTags,
  siteCategoryId,
  siteCategorySet,
  siteTagIds,
  tagAddress,
} from './public-reads';
import type { TreeCategory } from './taxonomy-tree';

// The pure rules of the site's reads (blog upgrade PR 4.2). The use cases over the store are in
// application/use-cases/blog-public-reads.spec.ts.

const cat = (id: string, more: Partial<TreeCategory> = {}): TreeCategory => ({
  id,
  parentId: null,
  shown: true,
  mergedIntoId: null,
  archivedAt: null,
  ...more,
});
const byId = (list: readonly TreeCategory[]) => new Map(list.map((c) => [c.id, c]));

describe('site categories', () => {
  const drinks = cat('drinks');
  const tea = cat('tea', { parentId: 'drinks' });
  const herbal = cat('herbal', { mergedIntoId: 'tea' });
  const hidden = cat('hidden', { parentId: 'drinks', shown: false });
  const old = cat('old', { archivedAt: 'yes' });
  const all = [drinks, tea, herbal, hidden, old];

  it('shows a post under the merge target, and under nothing when that is off the site', () => {
    expect(siteCategoryId('herbal', byId(all))).toBe('tea');
    expect(siteCategoryId('tea', byId(all))).toBe('tea');
    expect(siteCategoryId('hidden', byId(all))).toBeNull();
    expect(siteCategoryId('old', byId(all))).toBeNull();
    expect(siteCategoryId('unknown', byId(all))).toBeNull();
    expect(siteCategoryId(null, byId(all))).toBeNull();
    const parentOff = [cat('drinks', { shown: false }), tea, herbal];
    expect(siteCategoryId('herbal', byId(parentOff))).toBeNull();
  });

  it('leads an address to its page, a move to the final category, or nothing', () => {
    const map = byId(all);
    expect(categoryAddress(tea, null, map)).toEqual({ kind: 'page', item: tea });
    expect(categoryAddress(herbal, null, map)).toEqual({ kind: 'redirect', item: tea });
    expect(categoryAddress(null, herbal, map)).toEqual({ kind: 'redirect', item: tea });
    expect(categoryAddress(null, tea, map)).toEqual({ kind: 'redirect', item: tea });
    expect(categoryAddress(hidden, null, map)).toBeNull();
    expect(categoryAddress(old, null, map)).toBeNull();
    expect(categoryAddress(null, null, map)).toBeNull();
  });

  it('reads a category set with merges and the subcategories on the site only', () => {
    expect([...siteCategorySet('drinks', all)].sort()).toEqual(['drinks', 'herbal', 'tea']);
    expect([...siteCategorySet('tea', all)].sort()).toEqual(['herbal', 'tea']);
  });

  it('counts distinct live posts, with and without subcategories', () => {
    const uses = [
      { postId: 'p1', categoryId: 'herbal', tagIds: [] },
      { postId: 'p2', categoryId: 'tea', tagIds: [] },
      { postId: 'p3', categoryId: 'drinks', tagIds: [] },
      { postId: 'p4', categoryId: 'hidden', tagIds: [] },
      { postId: 'p5', categoryId: null, tagIds: [] },
    ];
    const counts = countSiteCategories(all, uses);
    expect(counts.get('drinks')).toEqual({ posts: 1, postsWithSubcategories: 3 });
    expect(counts.get('tea')).toEqual({ posts: 2, postsWithSubcategories: 2 });
    expect(counts.has('hidden')).toBe(false);
    expect(counts.has('herbal')).toBe(false);
  });
});

describe('site tags', () => {
  const lamb = { id: 'lamb', hidden: false, mergedIntoId: null };
  const mutton = { id: 'mutton', hidden: false, mergedIntoId: 'lamb' };
  const secret = { id: 'secret', hidden: true, mergedIntoId: null };
  const tags = [lamb, mutton, secret];
  const map = new Map(tags.map((t) => [t.id, t]));

  it('shows each tag through its merge target once, hidden ones left out', () => {
    expect(siteTagIds(['mutton', 'lamb', 'secret', 'unknown'], map)).toEqual(['lamb']);
  });

  it('leads a tag address to its page or its final tag; hidden has none', () => {
    expect(tagAddress(lamb, null, map)).toEqual({ kind: 'page', item: lamb });
    expect(tagAddress(mutton, null, map)).toEqual({ kind: 'redirect', item: lamb });
    expect(tagAddress(null, lamb, map)).toEqual({ kind: 'redirect', item: lamb });
    expect(tagAddress(secret, null, map)).toBeNull();
  });

  it('counts a post holding two tags of one merge set once', () => {
    const counts = countSiteTags(tags, [
      { postId: 'p1', categoryId: null, tagIds: ['lamb', 'mutton'] },
      { postId: 'p2', categoryId: null, tagIds: ['mutton', 'secret'] },
    ]);
    expect([...counts]).toEqual([['lamb', 2]]);
  });
});
