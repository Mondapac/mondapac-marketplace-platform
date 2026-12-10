import { describe, expect, it } from 'vitest';
import { placeFor } from './feature-set-dnd.tsx';

const groups = [
  { code: 'a', rows: ['r1', 'r2', 'r3'] },
  { code: 'b', rows: ['s1', 's2'] },
  { code: 'empty', rows: [] },
];

describe('placeFor', () => {
  it('puts a row where the row it is dropped on was, in its own group', () => {
    expect(placeFor(groups, 'r1', 'row:r3', false)).toEqual({ group: 'a', index: 2 });
    expect(placeFor(groups, 'r3', 'row:r1', false)).toEqual({ group: 'a', index: 0 });
    expect(placeFor(groups, 'r2', 'row:r2', false)).toEqual({ group: 'a', index: 1 });
  });

  it('puts a row before or after a row of another group by where the pointer is', () => {
    expect(placeFor(groups, 'r1', 'row:s1', false)).toEqual({ group: 'b', index: 0 });
    expect(placeFor(groups, 'r1', 'row:s1', true)).toEqual({ group: 'b', index: 1 });
    expect(placeFor(groups, 'r1', 'row:s2', true)).toEqual({ group: 'b', index: 2 });
  });

  it('appends to a group dropped on, including an empty one', () => {
    expect(placeFor(groups, 'r1', 'drop:empty', false)).toEqual({ group: 'empty', index: 0 });
    expect(placeFor(groups, 'r1', 'drop:b', false)).toEqual({ group: 'b', index: 2 });
    expect(placeFor(groups, 'r1', 'drop:a', false)).toEqual({ group: 'a', index: 2 });
  });

  it('gives no place for nothing or an unknown target', () => {
    expect(placeFor(groups, 'r1', undefined, false)).toBeNull();
    expect(placeFor(groups, 'r1', 'row:zzz', false)).toBeNull();
    expect(placeFor(groups, 'r1', 'group:b', false)).toBeNull();
  });
});
