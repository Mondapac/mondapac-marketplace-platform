import type { Id } from '@mondapac/shared-kernel';
import { effectivePreset, presetOf, type AllergenPresetRow } from './category-allergen-preset';

const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}` as Id<'Category'>;
const OFFERED = ['peanut', 'milk', 'egg', 'soy'];
const row = (n: number, code: string, mark: 'contains' | 'may-contain'): AllergenPresetRow => ({
  categoryId: id(n),
  allergenCode: code,
  mark,
});

describe('presetOf', () => {
  it('keeps the Market order and accepts an empty preset', () => {
    const made = presetOf(['soy', 'milk'], ['egg'], OFFERED);
    expect(made).toEqual({ ok: true, value: { contains: ['milk', 'soy'], mayContain: ['egg'] } });
    expect(presetOf([], [], OFFERED)).toEqual({
      ok: true,
      value: { contains: [], mayContain: [] },
    });
  });

  it('refuses an unoffered code, a duplicate, a code in both lists and a wrong type', () => {
    const failed = (a: unknown, b: unknown) => {
      const result = presetOf(a, b, OFFERED);
      return result.ok ? null : result.error.fields;
    };
    expect(failed(['lupin'], [])).toEqual([{ path: 'contains', code: 'value' }]);
    expect(failed(['milk', 'milk'], [])).toEqual([{ path: 'contains', code: 'duplicate' }]);
    expect(failed(['milk'], ['milk'])).toEqual([{ path: 'mayContain', code: 'also-contains' }]);
    expect(failed('milk', [])).toEqual([{ path: 'contains', code: 'type' }]);
    expect(failed([1], [])).toEqual([{ path: 'contains', code: 'value' }]);
  });
});

describe('effectivePreset', () => {
  const chain = [id(1), id(2), id(3)];
  it('takes the nearest category that holds a preset, whole', () => {
    const rows = [
      row(2, 'milk', 'contains'),
      row(3, 'egg', 'contains'),
      row(3, 'soy', 'may-contain'),
    ];
    expect(effectivePreset(chain, rows, OFFERED)).toEqual({
      categoryId: id(2),
      contains: ['milk'],
      mayContain: [],
    });
  });
  it('is null when no category has one, and skips a preset the Market no longer offers', () => {
    expect(effectivePreset(chain, [], OFFERED)).toBeNull();
    const rows = [row(1, 'lupin', 'contains'), row(3, 'egg', 'contains')];
    expect(effectivePreset(chain, rows, OFFERED)?.categoryId).toBe(id(3));
  });
  it('ignores rows of categories outside the chain', () => {
    expect(effectivePreset([id(1)], [row(9, 'milk', 'contains')], OFFERED)).toBeNull();
  });
});
