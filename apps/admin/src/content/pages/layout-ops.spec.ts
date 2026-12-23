import { describe, expect, it } from 'vitest';
import {
  blockingModule,
  destinations,
  locate,
  moveModule,
  removeSection,
  setPreset,
} from './layout-ops.ts';
import { fitsColumn, isInternalPath, type Layout, type Section } from './layout-types.ts';

const sec = (id: string, preset: Section['preset'], columns: string[][]): Section => ({
  id,
  preset,
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: columns.map((modules) => ({ modules })),
});
const layout: Layout = {
  main: [sec('s1', 'halves', [['a', 'b'], ['c']]), sec('s2', 'one', [[]])],
};

describe('layout changes', () => {
  it('finds a module', () => {
    expect(locate(layout, 'c')).toEqual({ slot: 'main', section: 0, column: 1, index: 0 });
    expect(locate(layout, 'zzz')).toBeNull();
  });

  it('moves a module inside a column, counting the place after it is taken out', () => {
    const next = moveModule(layout, 'a', { slot: 'main', section: 0, column: 0, index: 1 });
    expect(next?.main?.[0]?.columns[0]?.modules).toEqual(['b', 'a']);
  });

  it('moves a module to another section and keeps every id exactly once', () => {
    const next = moveModule(layout, 'b', { slot: 'main', section: 1, column: 0, index: 0 });
    expect(next?.main?.[0]?.columns[0]?.modules).toEqual(['a']);
    expect(next?.main?.[1]?.columns[0]?.modules).toEqual(['b']);
  });

  it('refuses a column that is too narrow for the module', () => {
    const next = moveModule(
      layout,
      'a',
      { slot: 'main', section: 0, column: 1, index: 0 },
      () => true,
      () => 'product-shelf',
    );
    expect(next).toBeNull();
    expect(fitsColumn('product-shelf', 'two-thirds-one-third', 0)).toBe(true);
    expect(fitsColumn('product-shelf', 'halves', 0)).toBe(false);
    expect(fitsColumn('banner', 'quarters', 3)).toBe(true);
  });

  it('puts the modules of removed columns into the last kept column', () => {
    const three = { main: [sec('s1', 'thirds', [['a'], ['b'], ['c']])] };
    const next = setPreset(three, 'main', 0, 'halves');
    expect(next?.main?.[0]?.columns.map((c) => c.modules)).toEqual([['a'], ['b', 'c']]);
  });

  it('refuses a layout that would squeeze a module out of its column, and names it', () => {
    const wide = { main: [sec('s1', 'two-thirds-one-third', [['a'], []])] };
    const moduleOf = () => 'product-shelf';
    expect(setPreset(wide, 'main', 0, 'halves', moduleOf)).toBeNull();
    expect(blockingModule(wide, 'main', 0, 'halves', moduleOf)).toBe('product-shelf');
    expect(blockingModule(wide, 'main', 0, 'one', moduleOf)).toBeNull();
  });

  it('removes only an empty section', () => {
    expect(removeSection(layout, 'main', 0)).toBeNull();
    expect(removeSection(layout, 'main', 1)?.main).toHaveLength(1);
  });

  it('lists every column with whether the module fits and whether it is full', () => {
    const list = destinations(layout, 'product-shelf', () => true, 1);
    expect(list.map((d) => [d.section, d.column, d.fits, d.full])).toEqual([
      [0, 0, false, true],
      [0, 1, false, true],
      [1, 0, true, false],
    ]);
  });

  it('accepts only paths of this site for See all', () => {
    expect(isInternalPath('/offers')).toBe(true);
    expect(isInternalPath('//evil.test')).toBe(false);
    expect(isInternalPath('https://evil.test')).toBe(false);
    expect(isInternalPath('/a/../b')).toBe(false);
  });
});
