import {
  countCategories,
  finalCategoryId,
  hiddenByParent,
  mergeProblem,
  placementProblem,
  shownOnSite,
  stateOf,
  type TreeCategory,
} from './taxonomy-tree';

const cat = (id: string, more: Partial<TreeCategory> = {}): TreeCategory => ({
  id,
  parentId: null,
  shown: true,
  mergedIntoId: null,
  archivedAt: null,
  ...more,
});

// Recipes > Quick dinners, Ramadan; News; Old (merged into News); Gone (archived).
const recipes = cat('recipes');
const quick = cat('quick', { parentId: 'recipes' });
const ramadan = cat('ramadan', { parentId: 'recipes' });
const news = cat('news');
const old = cat('old', { mergedIntoId: 'news' });
const gone = cat('gone', { archivedAt: '2026-12-20T00:00:00Z' });
const all = [recipes, quick, ramadan, news, old, gone];
const byId = (list: readonly TreeCategory[]) => new Map(list.map((c) => [c.id, c]));

describe('category state and the parent rule', () => {
  it('names the state and shows a subcategory only when it and its parent are shown and active', () => {
    expect(all.map(stateOf)).toEqual([
      'active',
      'active',
      'active',
      'active',
      'merged',
      'archived',
    ]);
    expect(shownOnSite(quick, byId(all))).toBe(true);
    const hiddenParent = [cat('recipes', { shown: false }), quick];
    expect(shownOnSite(quick, byId(hiddenParent))).toBe(false);
    expect(hiddenByParent(quick, byId(hiddenParent))).toBe(true);
    expect(
      hiddenByParent(cat('quick', { parentId: 'recipes', shown: false }), byId(hiddenParent)),
    ).toBe(false);
    expect(shownOnSite(old, byId(all))).toBe(false);
    expect(shownOnSite(gone, byId(all))).toBe(false);
  });

  it('follows a merge one step to the final category', () => {
    expect(finalCategoryId('old', byId(all))).toBe('news');
    expect(finalCategoryId('news', byId(all))).toBe('news');
    expect(finalCategoryId('unknown', byId(all))).toBeNull();
  });
});

describe('placement (two levels)', () => {
  it('allows the top level and an active top-level parent only', () => {
    expect(placementProblem(news, null, all)).toBeNull();
    expect(placementProblem(news, 'recipes', all)).toBeNull();
    expect(placementProblem(news, 'quick', all)).toBe('depth');
    expect(placementProblem(news, 'news', all)).toBe('parent-not-found');
    expect(placementProblem(news, 'old', all)).toBe('parent-not-found');
    expect(placementProblem(news, 'missing', all)).toBe('parent-not-found');
  });

  it('keeps a category with active subcategories at the top level', () => {
    expect(placementProblem(recipes, 'news', all)).toBe('depth');
    const archivedChildren = [
      cat('recipes'),
      cat('quick', { parentId: 'recipes', archivedAt: 'x' }),
      news,
    ];
    expect(placementProblem(archivedChildren[0]!, 'news', archivedChildren)).toBeNull();
  });
});

describe('merge contract', () => {
  it('needs an active target that is not a source nor a subcategory of one', () => {
    expect(mergeProblem('news', ['ramadan'], all)).toBeNull();
    expect(mergeProblem('gone', ['ramadan'], all)).toEqual({
      path: 'targetId',
      code: 'not-active',
    });
    expect(mergeProblem('old', ['ramadan'], all)).toEqual({ path: 'targetId', code: 'not-active' });
    expect(mergeProblem('nope', ['ramadan'], all)).toEqual({ path: 'targetId', code: 'not-found' });
    expect(mergeProblem('news', ['news'], all)).toEqual({ path: 'sourceIds[0]', code: 'same' });
    expect(mergeProblem('news', ['ramadan', 'old'], all)).toEqual({
      path: 'sourceIds[1]',
      code: 'not-active',
    });
    expect(mergeProblem('quick', ['recipes'], all)).toEqual({
      path: 'targetId',
      code: 'subcategory',
    });
  });

  it('hands subcategories only to a top-level target', () => {
    expect(mergeProblem('news', ['recipes'], all)).toBeNull();
    expect(mergeProblem('quick', ['news'], [...all, cat('x', { parentId: 'news' })])).toEqual({
      path: '',
      code: 'depth',
    });
  });
});

describe('counts', () => {
  it('counts distinct posts of the set (merged ones added) and of the tree, live and all', () => {
    const counts = countCategories(all, [
      // live in quick, open draft moved to ramadan
      { postId: 'p1', live: 'quick', published: true, open: 'ramadan' },
      // paused: in all, not live
      { postId: 'p2', live: 'quick', published: false, open: null },
      // a draft only, in recipes itself
      { postId: 'p3', live: null, published: false, open: 'recipes' },
      // live in old (merged into news) and its draft in news: once
      { postId: 'p4', live: 'old', published: true, open: 'news' },
      { postId: 'p5', live: 'news', published: true, open: null },
      { postId: 'p6', live: 'gone', published: true, open: null },
    ]);
    expect(counts.get('quick')).toEqual({
      live: 1,
      all: 2,
      liveWithSubcategories: 1,
      allWithSubcategories: 2,
    });
    expect(counts.get('ramadan')).toMatchObject({ live: 0, all: 1 });
    expect(counts.get('recipes')).toEqual({
      live: 0,
      all: 1,
      liveWithSubcategories: 1,
      allWithSubcategories: 3,
    });
    expect(counts.get('news')).toMatchObject({ live: 2, all: 2 });
    expect(counts.get('old')).toMatchObject({ live: 1, all: 1 });
    expect(counts.get('gone')).toMatchObject({ live: 1, all: 1 });
  });
});
