import { describe, expect, it } from 'vitest';
import { keepHiddenColumns } from './columns.ts';

describe('keepHiddenColumns', () => {
  const hidden = (id: string) => id === 'similar';

  it('puts a column the tab does not have back at its place', () => {
    expect(keepHiddenColumns(['sellers', 'products'], ['similar', 'products'], hidden)).toEqual([
      'similar',
      'sellers',
      'products',
    ]);
    expect(keepHiddenColumns([], ['products', 'similar'], hidden)).toEqual(['similar']);
  });

  it('adds nothing the admin had taken off, and nothing twice', () => {
    expect(keepHiddenColumns(['products'], ['products', 'sellers'], hidden)).toEqual(['products']);
    expect(keepHiddenColumns(['similar'], ['similar'], hidden)).toEqual(['similar']);
  });
});
