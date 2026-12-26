import type { Id } from '@mondapac/shared-kernel';
import type { EditableCategory } from './category-edit';
import {
  effectiveTaxRule,
  restructureTaxChanges,
  taxChainOf,
  taxDefaultsOf,
  taxDraftSubject,
  taxRuleChanges,
  taxRuleScope,
  taxRuleValueOf,
  type TaxRuleValue,
} from './category-tax-rule';

// The tax rule of a category (ADR-0073 decision 8): the nearest rule wins, no rule means the seller
// must choose, and which live categories a new rule or a move touches.

const cat = (n: number) =>
  `01990000-0000-7000-8000-000000000e${n.toString().padStart(2, '0')}` as Id<'Category'>;
const code = (taxCategoryCode: string): TaxRuleValue => ({
  choice: 'tax-category',
  taxCategoryCode,
});
const SELLER: TaxRuleValue = { choice: 'seller-chooses', taxCategoryCode: null };
const PARENT: TaxRuleValue = { choice: 'parent', taxCategoryCode: null };
const OFFERED = ['standard', 'zero', 'reduced'];

const node = (
  n: number,
  parent: number | null,
  status: EditableCategory['status'] = 'active',
  mergedInto: number | null = null,
) =>
  ({
    id: cat(n),
    parentId: parent === null ? null : cat(parent),
    status,
    mergedIntoId: mergedInto === null ? null : cat(mergedInto),
  }) as EditableCategory;

// 1 > 2 > 3 and 1 > 4; 5 a department; 6 merged into 3; 7 archived under 2; 8 hidden under 2.
const TREE = [
  node(1, null),
  node(2, 1),
  node(3, 2),
  node(4, 1),
  node(5, null),
  node(6, 1, 'merged', 3),
  node(7, 2, 'archived'),
  node(8, 2, 'hidden'),
];
const chain = (n: number) =>
  taxChainOf((id) => TREE.find((entry) => entry.id === id)?.parentId ?? null, cat(n));
const rules = (...pairs: [number, TaxRuleValue][]) =>
  new Map<string, TaxRuleValue>(pairs.map(([n, value]) => [cat(n), value]));

describe('taxRuleValueOf', () => {
  it('takes each choice, the code only with a tax category', () => {
    expect(taxRuleValueOf('tax-category', 'zero', OFFERED)).toEqual({
      ok: true,
      value: code('zero'),
    });
    expect(taxRuleValueOf('seller-chooses', undefined, OFFERED)).toEqual({
      ok: true,
      value: SELLER,
    });
    expect(taxRuleValueOf('parent', null, OFFERED)).toEqual({ ok: true, value: PARENT });
  });

  it.each([
    [undefined, undefined, 'choice', 'required'],
    ['none', undefined, 'choice', 'value'],
    ['tax-category', undefined, 'taxCategoryCode', 'required'],
    ['tax-category', 'other', 'taxCategoryCode', 'value'],
    ['tax-category', 7, 'taxCategoryCode', 'value'],
    ['parent', 'zero', 'taxCategoryCode', 'not-expected'],
  ])('refuses %s with %s', (choice, taxCode, path, reason) => {
    expect(taxRuleValueOf(choice, taxCode, OFFERED)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: reason }] },
    });
  });
});

describe('effectiveTaxRule', () => {
  it('means "the seller must choose" with no rule on the way up', () => {
    expect(effectiveTaxRule(chain(3), rules(), OFFERED)).toEqual({
      taxCategoryCode: null,
      sourceCategoryId: null,
    });
  });

  it('takes the nearest rule, itself first, and looks past one that follows its parent', () => {
    const held = rules([1, code('standard')], [2, code('zero')], [3, PARENT]);
    expect(effectiveTaxRule(chain(3), held, OFFERED)).toEqual({
      taxCategoryCode: 'zero',
      sourceCategoryId: cat(2),
    });
    expect(effectiveTaxRule(chain(4), held, OFFERED).sourceCategoryId).toBe(cat(1));
  });

  it('stops at "the seller must choose" and at a code the Market dropped', () => {
    const held = rules([1, code('standard')], [2, SELLER], [4, code('gone')]);
    expect(effectiveTaxRule(chain(3), held, OFFERED)).toEqual({
      taxCategoryCode: null,
      sourceCategoryId: cat(2),
    });
    expect(effectiveTaxRule(chain(4), held, OFFERED)).toEqual({
      taxCategoryCode: null,
      sourceCategoryId: cat(4),
    });
  });
});

describe('taxRuleChanges', () => {
  it('names the category and the live ones that follow it, a hidden one too', () => {
    const changes = taxRuleChanges(TREE, rules([3, code('zero')]), OFFERED, cat(1), code('zero'));
    expect(changes.map((change) => change.categoryId)).toEqual([cat(1), cat(2), cat(4), cat(8)]);
    expect(changes[0]).toEqual({ categoryId: cat(1), from: null, to: 'zero' });
  });

  it('sees no change between "not set" and "the seller must choose"', () => {
    expect(taxRuleChanges(TREE, rules(), OFFERED, cat(1), SELLER)).toEqual([]);
  });
});

describe('restructureTaxChanges', () => {
  const move = (id: number, parent: number | null) => ({
    changes: [
      { id: cat(id), kind: 'moved' as const, parentId: parent === null ? null : cat(parent) },
    ],
  });

  it('is empty while the tree has no rule', () => {
    expect(restructureTaxChanges(TREE, rules(), OFFERED, move(2, 5))).toEqual([]);
  });

  it('names the moved categories that inherit another value', () => {
    const held = rules([1, code('standard')], [5, code('zero')], [3, code('reduced')]);
    expect(restructureTaxChanges(TREE, held, OFFERED, move(2, 5))).toEqual([
      { categoryId: cat(2), from: 'standard', to: 'zero' },
      { categoryId: cat(8), from: 'standard', to: 'zero' },
    ]);
  });

  it('is empty for a moved category with its own rule and for equal parents', () => {
    const own = rules([1, code('standard')], [2, code('zero')]);
    expect(restructureTaxChanges(TREE, own, OFFERED, move(2, 5))).toEqual([]);
    const equal = rules([1, code('zero')], [5, code('zero')]);
    expect(restructureTaxChanges(TREE, equal, OFFERED, move(2, 5))).toEqual([]);
  });

  it('compares a merged category with the one its products go to, and the children it moves', () => {
    const held = rules([2, code('zero')], [5, code('standard')]);
    const merge = {
      changes: [
        { id: cat(2), kind: 'merged' as const, mergedIntoId: cat(5) },
        { id: cat(3), kind: 'moved' as const, parentId: cat(5) },
        { id: cat(8), kind: 'moved' as const, parentId: cat(5) },
      ],
    };
    expect(
      restructureTaxChanges(TREE, held, OFFERED, merge).map((change) => change.categoryId),
    ).toEqual([cat(2), cat(3), cat(8)]);
    // Equal values, or "not set" beside "the seller must choose": nothing changes.
    const same = rules([2, code('zero')], [5, code('zero')]);
    expect(restructureTaxChanges(TREE, same, OFFERED, merge)).toEqual([]);
    expect(restructureTaxChanges(TREE, rules([2, SELLER]), OFFERED, merge)).toEqual([]);
  });

  it('leaves an archived category out', () => {
    const held = rules([3, code('zero')]);
    const archive = { changes: [{ id: cat(3), kind: 'archived' as const }] };
    expect(restructureTaxChanges(TREE, held, OFFERED, archive)).toEqual([]);
  });
});

describe('taxRuleScope', () => {
  it('holds the followers and the rows merged into them, not a branch with its own rule', () => {
    expect(taxRuleScope(TREE, rules(), cat(2))).toEqual({
      live: [cat(2), cat(3), cat(8)],
      withMerged: [cat(2), cat(3), cat(8), cat(6)],
    });
    expect(taxRuleScope(TREE, rules([3, SELLER]), cat(1)).withMerged).toEqual([
      cat(1),
      cat(2),
      cat(4),
      cat(8),
    ]);
  });
});

it('binds a code to one draft on one tree version', () => {
  expect(taxDraftSubject({ id: cat(1) as never, treeVersion: 12 })).toBe(`${cat(1)}:12`);
});

describe('taxDefaultsOf', () => {
  const defaultOf = taxDefaultsOf(
    TREE,
    rules([1, code('standard')], [3, code('zero')], [4, SELLER], [5, code('gone')]),
    OFFERED,
  );
  it('answers with the nearest rule, null where the seller must choose', () => {
    expect([1, 2, 3, 4].map((n) => defaultOf(cat(n)))).toEqual([
      'standard',
      'standard',
      'zero',
      null,
    ]);
  });
  it('answers for the category a merged one resolves to', () => {
    expect(defaultOf(cat(6))).toBe('zero');
  });
  it('gives nothing for a code the Market no longer lists and for an unknown category', () => {
    expect(defaultOf(cat(5))).toBeNull();
    expect(defaultOf(cat(99))).toBeNull();
  });
});
