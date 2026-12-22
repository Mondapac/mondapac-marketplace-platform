import { describe, expect, it } from 'vitest';
import { TOP, dropIndex, pathNames, placeOf, targetReasons } from './restructure-model.ts';
import type { CategoryRow } from './types.ts';

const row = (
  id: string,
  parentId: string | null,
  depth: number,
  over: Partial<CategoryRow> = {},
): CategoryRow => ({
  id,
  parentId,
  slug: id,
  status: 'active',
  mergedIntoId: null,
  names: [{ locale: 'en', name: id.toUpperCase() }],
  depth,
  position: 0,
  version: 1,
  counts: { liveProducts: 0, liveProductsDirect: 0, offers: 0 },
  featureSetId: null,
  featureSetCode: null,
  featureSetFromCategoryId: null,
  inherited: false,
  ...over,
});
const products = (n: number) => ({ counts: { liveProducts: n, liveProductsDirect: n, offers: 0 } });

// a (dept) > b > c (leaf with products), d (dept) > e, f (archived)
const rows = [
  row('a', null, 0),
  row('b', 'a', 1),
  row('c', 'b', 2, products(5)),
  row('d', null, 0),
  row('e', 'd', 1),
  row('f', 'd', 1, { status: 'archived' }),
  row('g', 'd', 1),
];

describe('targetReasons', () => {
  it('marks the current parent and the top level when it is already there', () => {
    const own = targetReasons(rows, rows[1]!, 'move', 4);
    expect(own.get('a')).toEqual({ code: 'current-parent' });
    const dept = targetReasons(rows, rows[0]!, 'move', 4);
    expect(dept.get(TOP)).toEqual({ code: 'current-parent' });
  });

  it('marks a target the subtree would pass the depth limit under', () => {
    // b (with c below) is 2 levels tall; under e (level 2) it would reach level 4 > 3.
    const out = targetReasons(rows, rows[1]!, 'move', 3);
    expect(out.get('e')).toEqual({ code: 'too-deep', max: 3 });
    expect(out.get('d')).toBeUndefined();
    // Without a limit the API decides.
    expect(targetReasons(rows, rows[1]!, 'move', undefined).get('e')).toBeUndefined();
  });

  it('marks a target that would put products on level 1 or 2', () => {
    // c has products; moved under d it sits on level 2.
    const out = targetReasons(rows, rows[2]!, 'move', 4);
    expect(out.get('d')).toEqual({ code: 'products-upper', total: 5 });
    expect(out.get('e')).toBeUndefined();
  });

  it('takes the target level itself for a merge', () => {
    // c merged into d: its products sit on level 1.
    expect(targetReasons(rows, rows[2]!, 'merge', 4).get('d')).toEqual({
      code: 'products-upper',
      total: 5,
    });
    // A merge has no current parent and no top level.
    const merged = targetReasons(rows, rows[4]!, 'merge', 4);
    expect(merged.get('d')).toBeUndefined();
    expect(merged.has(TOP)).toBe(false);
  });
});

describe('dropIndex and placeOf', () => {
  it('takes the place of the row it is dropped on, among live siblings', () => {
    // Live children of d: e, g (f is archived).
    expect(dropIndex(rows, 'e', 'g')).toBe(1);
    expect(dropIndex(rows, 'g', 'e')).toBe(0);
    expect(placeOf(rows, 'g')).toEqual({ index: 1, total: 2 });
  });

  it('stays put for the same row, another parent or a row that is not live', () => {
    expect(dropIndex(rows, 'e', 'e')).toBeNull();
    expect(dropIndex(rows, 'e', 'b')).toBeNull();
    expect(dropIndex(rows, 'e', 'f')).toBeNull();
    expect(placeOf(rows, 'f')).toBeNull();
  });
});

describe('pathNames', () => {
  it('lists the names from the department down', () => {
    expect(pathNames(rows, 'c', 'en')).toEqual(['A', 'B', 'C']);
    expect(pathNames(rows, null, 'en')).toEqual([]);
  });
});
