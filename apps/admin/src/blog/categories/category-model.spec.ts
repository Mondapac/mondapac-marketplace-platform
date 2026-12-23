import { describe, expect, it } from 'vitest';
import {
  blankForm,
  bodyOf,
  chipCounts,
  dropPlan,
  edgesOf,
  errorKey,
  formOf,
  formProblem,
  localeState,
  rebaseForm,
  sameForm,
  slugFrom,
  stepPlan,
  treeRows,
  underPlan,
  visibleRows,
  type BlogCategory,
} from './category-model.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const locales = { default: 'en-AU', supported: ['en-AU', 'ms-MY'] };

function category(n: number, over: Partial<BlogCategory> = {}): BlogCategory {
  return {
    id: id(n),
    slug: `c-${n}`,
    position: n,
    parentId: null,
    names: { 'en-AU': `Category ${n}` },
    texts: {},
    coverImageId: null,
    shown: true,
    shownOnSite: true,
    hiddenByParent: false,
    state: 'active',
    mergedIntoId: null,
    mergedAt: null,
    archivedAt: null,
    deletable: false,
    counts: { live: 1, all: 2, liveWithSubcategories: 1, allWithSubcategories: 2 },
    ...over,
  };
}

// Recipes (1) > Quick dinners (2), Ramadan (3); News (4); Seller stories (5); archived (6),
// merged into News (7).
const tree: BlogCategory[] = [
  category(4, { names: { 'en-AU': 'News' }, position: 2 }),
  category(1, { names: { 'en-AU': 'Recipes' }, position: 1 }),
  category(3, { names: { 'en-AU': 'Ramadan' }, parentId: id(1), position: 2 }),
  category(2, { names: { 'en-AU': 'Quick dinners' }, parentId: id(1), position: 1 }),
  category(5, {
    names: { 'en-AU': 'Seller stories' },
    position: 3,
    shown: false,
    shownOnSite: false,
    texts: { 'en-AU': { description: 'Stories', seoTitle: null, seoDescription: null } },
  }),
  category(6, { state: 'archived', archivedAt: '2026-12-20T00:00:00Z' }),
  category(7, { state: 'merged', mergedIntoId: id(4), mergedAt: '2026-12-21T00:00:00Z' }),
];
const ids = (rows: { category: BlogCategory }[]) => rows.map((row) => row.category.id);

describe('blog category tree', () => {
  it('orders the active tree: each top category followed by its subcategories', () => {
    const rows = treeRows(tree);
    expect(ids(rows)).toEqual([id(1), id(2), id(3), id(4), id(5)]);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1, 0, 0]);
  });

  it('cuts the tree by search and chip, and lists merged and archived flat', () => {
    expect(ids(visibleRows(tree, 'ramad', null, 'en-AU'))).toEqual([id(3)]);
    expect(ids(visibleRows(tree, 'c-4', null, 'en-AU'))).toEqual([id(4)]);
    expect(ids(visibleRows(tree, '', 'hidden', 'en-AU'))).toEqual([id(5)]);
    expect(ids(visibleRows(tree, '', 'no-description', 'en-AU'))).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
    ]);
    expect(ids(visibleRows(tree, '', 'archived', 'en-AU'))).toEqual([id(6)]);
    expect(ids(visibleRows(tree, '', 'merged', 'en-AU'))).toEqual([id(7)]);
    expect(chipCounts(tree, 'en-AU')).toEqual({
      hidden: 1,
      'no-description': 4,
      merged: 1,
      archived: 1,
    });
  });

  it('moves a row one step among its siblings, never past the edge', () => {
    const down = stepPlan(tree, id(2), 'down');
    expect(down).toEqual({
      ok: true,
      plan: { parentId: id(1), ids: [id(3), id(2)], position: 2, of: 2 },
    });
    expect(stepPlan(tree, id(2), 'up')).toEqual({ ok: false, reason: 'none' });
    expect(edgesOf(tree, id(4))).toEqual({ first: false, last: false });
    expect(edgesOf(tree, id(5))).toEqual({ first: false, last: true });
  });

  it('works out a drop before, after and under a row', () => {
    // Ramadan dropped before Recipes: it becomes the first top category.
    expect(dropPlan(tree, id(3), id(1), 'before')).toEqual({
      ok: true,
      plan: { parentId: null, ids: [id(3), id(1), id(4), id(5)], position: 1, of: 4 },
    });
    // News dropped inside Recipes: it becomes its first subcategory.
    expect(dropPlan(tree, id(4), id(1), 'inside')).toEqual({
      ok: true,
      plan: { parentId: id(1), ids: [id(4), id(2), id(3)], position: 1, of: 3 },
    });
    // Inside a subcategory means after it (two levels only).
    expect(dropPlan(tree, id(5), id(2), 'inside')).toEqual({
      ok: true,
      plan: { parentId: id(1), ids: [id(2), id(5), id(3)], position: 2, of: 3 },
    });
  });

  it('refuses a category with subcategories under another, and a drop that changes nothing', () => {
    expect(dropPlan(tree, id(1), id(4), 'inside')).toEqual({ ok: false, reason: 'depth' });
    expect(dropPlan(tree, id(1), id(2), 'after')).toEqual({ ok: false, reason: 'depth' });
    expect(dropPlan(tree, id(2), id(3), 'before')).toEqual({ ok: false, reason: 'none' });
    expect(dropPlan(tree, id(2), id(2), 'after')).toEqual({ ok: false, reason: 'none' });
    expect(dropPlan(tree, id(6), id(1), 'after')).toEqual({ ok: false, reason: 'none' });
  });

  it('moves under a top category or to the top level with Move under', () => {
    expect(underPlan(tree, id(5), id(1))).toEqual({
      ok: true,
      plan: { parentId: id(1), ids: [id(2), id(3), id(5)], position: 3, of: 3 },
    });
    expect(underPlan(tree, id(2), null)).toEqual({
      ok: true,
      plan: { parentId: null, ids: [id(1), id(4), id(5), id(2)], position: 4, of: 4 },
    });
    expect(underPlan(tree, id(1), id(4))).toEqual({ ok: false, reason: 'depth' });
    expect(underPlan(tree, id(2), id(1))).toEqual({ ok: false, reason: 'none' });
  });
});

describe('blog category form', () => {
  it('makes an address from a name', () => {
    expect(slugFrom('Quick dinners!')).toBe('quick-dinners');
    expect(slugFrom('  Café & Pâtisserie  ')).toBe('cafe-patisserie');
    expect(slugFrom('غذا')).toBe('');
  });

  it('sends the names, and every other field only when the panel changed it', () => {
    const stored = tree.find((each) => each.id === id(5))!;
    const base = formOf(stored, locales.supported);
    expect(bodyOf(base, locales, base)).toEqual({ names: { 'en-AU': 'Seller stories' } });
    const moved = {
      ...base,
      slug: ' seller-stories ',
      parentId: id(1),
      names: { ...base.names, 'ms-MY': ' Kisah ' },
      texts: { ...base.texts, 'ms-MY': { description: '', seoTitle: 'Kisah', seoDescription: '' } },
    };
    expect(bodyOf(moved, locales, base)).toEqual({
      names: { 'en-AU': 'Seller stories', 'ms-MY': 'Kisah' },
      texts: {
        'en-AU': { description: 'Stories', seoTitle: null, seoDescription: null },
        'ms-MY': { description: null, seoTitle: 'Kisah', seoDescription: null },
      },
      slug: 'seller-stories',
      parentId: id(1),
    });
    expect(bodyOf({ ...base, shown: true, coverImageId: id(9) }, locales, base)).toEqual({
      names: { 'en-AU': 'Seller stories' },
      shown: true,
      coverImageId: id(9),
    });
  });

  it('takes a change made from the list into the fields the panel did not change', () => {
    const stored = tree.find((each) => each.id === id(5))!;
    const base = formOf(stored, locales.supported);
    const typed = { ...base, names: { 'en-AU': 'Seller voices' } };
    // Meanwhile the row switch turned it on and a drag moved it under category 1.
    const next = formOf({ ...stored, shown: true, parentId: id(1) }, locales.supported);
    const rebased = rebaseForm(typed, base, next, locales.supported);
    expect(rebased).toEqual({ ...next, names: { 'en-AU': 'Seller voices' } });
    expect(bodyOf(rebased, locales, next)).toEqual({ names: { 'en-AU': 'Seller voices' } });
    // A field being edited keeps what was typed.
    const hiding = { ...base, shown: true };
    expect(rebaseForm(hiding, base, { ...next, shown: false }, locales.supported).shown).toBe(true);
  });

  it('sends a new category with its address and its parent when it has one', () => {
    const form = {
      ...blankForm(id(1)),
      slug: 'eid',
      names: { 'en-AU': 'Eid' },
      coverImageId: id(9),
    };
    expect(bodyOf(form, locales, null)).toEqual({
      names: { 'en-AU': 'Eid' },
      texts: { 'en-AU': { description: null, seoTitle: null, seoDescription: null } },
      slug: 'eid',
      parentId: id(1),
      shown: true,
      coverImageId: id(9),
    });
  });

  it('stops a missing main name, a bad address and texts without a name', () => {
    const good = { ...blankForm(), slug: 'eid', names: { 'en-AU': 'Eid' } };
    expect(formProblem(good, locales, true)).toBeNull();
    expect(formProblem({ ...good, names: {} }, locales, true)).toEqual({
      field: 'name',
      locale: 'en-AU',
    });
    expect(formProblem({ ...good, slug: 'Bad Slug' }, locales, true)).toEqual({ field: 'slug' });
    expect(formProblem({ ...good, slug: '' }, locales, true)).toEqual({ field: 'slug' });
    expect(
      formProblem(
        { ...good, texts: { 'ms-MY': { description: 'x', seoTitle: '', seoDescription: '' } } },
        locales,
        true,
      ),
    ).toEqual({ field: 'texts-without-name', locale: 'ms-MY' });
  });

  it('sees no change in typed spaces, and says how complete a language is', () => {
    const stored = tree.find((each) => each.id === id(5))!;
    const form = formOf(stored, locales.supported);
    expect(
      sameForm(form, { ...form, names: { 'en-AU': ' Seller stories ' } }, locales.supported),
    ).toBe(true);
    expect(sameForm(form, { ...form, shown: true }, locales.supported)).toBe(false);
    expect(localeState(form, 'en-AU')).toBe('complete');
    expect(localeState(form, 'ms-MY')).toBe('missing');
    expect(localeState({ ...form, texts: {} }, 'en-AU')).toBe('partial');
  });

  it('maps refusals to messages', () => {
    expect(errorKey(409, 'blog.category-depth')).toBe('depth');
    expect(errorKey(409, 'conflict.stale')).toBe('stale');
    expect(errorKey(409, 'blog.category-has-subcategories')).toBe('has-subcategories');
    expect(errorKey(503, 'x')).toBe('unreachable');
  });
});
