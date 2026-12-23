import { describe, expect, it } from 'vitest';
import { page, placement } from '../pages/test-data.ts';
import {
  blankItem,
  draftOf,
  errorKey,
  mapProblems,
  moved,
  requestOf,
  sameDraft,
  validate,
  type NavDraft,
} from './nav-form.ts';

const CAT = '0190a000-0000-7000-8000-0000000000d1';
const CAT_TWO = '0190a000-0000-7000-8000-0000000000d2';

const nav = page({
  id: null,
  kind: 'system',
  systemKey: 'navigation',
  draft: {
    versionNo: 2,
    updatedAt: '2026-11-02T02:00:00Z',
    settings: null,
    placements: {
      // The left menu has its own editor (Menus PR 3.1): the form neither reads nor sends it.
      rail: [
        placement({
          id: 'r1',
          module: 'nav-link',
          config: { label: 'Offers', icon: 'tag', target: { kind: 'path', path: '/offers' } },
        }),
      ],
      'drawer-categories': [
        placement({ id: 'p1', module: 'nav-category', config: { categoryId: CAT, label: 'Meat' } }),
        placement({
          id: 'p2',
          module: 'nav-category',
          enabled: false,
          config: { categoryId: CAT_TWO },
        }),
      ],
    },
  },
});

describe('draftOf and requestOf', () => {
  it('reads the Browse entries into rows, and never the left menu', () => {
    const draft = draftOf(nav);
    expect(Object.keys(draft)).toEqual(['drawer-categories']);
    expect(
      draft['drawer-categories'].map((row) => [row.categoryId, row.label, row.enabled]),
    ).toEqual([
      [CAT, 'Meat', true],
      [CAT_TWO, '', false],
    ]);
  });

  it('sends back what it read, in order, without the left menu', () => {
    expect(requestOf(draftOf(nav))).toEqual({
      slots: {
        'drawer-categories': [
          { config: { categoryId: CAT, label: 'Meat' }, enabled: true },
          { config: { categoryId: CAT_TWO }, enabled: false },
        ],
      },
    });
  });

  it('trims a label and leaves out a blank one', () => {
    const draft: NavDraft = {
      'drawer-categories': [
        { ...blankItem(), categoryId: CAT, label: '  ' },
        { ...blankItem(), categoryId: CAT_TWO, label: ' Fish ' },
      ],
    };
    expect(requestOf(draft).slots['drawer-categories']).toEqual([
      { config: { categoryId: CAT }, enabled: true },
      { config: { categoryId: CAT_TWO, label: 'Fish' }, enabled: true },
    ]);
  });

  it('knows an unchanged draft from a changed one', () => {
    const a = draftOf(nav);
    const rows = a['drawer-categories'];
    expect(sameDraft(a, draftOf(nav))).toBe(true);
    expect(sameDraft(a, { 'drawer-categories': moved(rows, 0, 1) })).toBe(false);
    expect(sameDraft(a, { 'drawer-categories': rows.slice(1) })).toBe(false);
  });
});

describe('validate', () => {
  it('asks for a category and checks the label length the way the API does', () => {
    expect(
      validate({
        'drawer-categories': [
          blankItem(),
          { ...blankItem(), categoryId: CAT, label: 'y'.repeat(41) },
        ],
      }),
    ).toEqual({
      [errorKey('drawer-categories', 0, 'categoryId')]: 'required',
      [errorKey('drawer-categories', 1, 'label')]: 'too-long',
    });
  });

  it('accepts what it read from the API', () => {
    expect(validate(draftOf(nav))).toEqual({});
  });
});

describe('mapProblems', () => {
  it('puts a refusal on the row the person sees and keeps the rest as other', () => {
    const { rows, other } = mapProblems([
      { path: 'slots.drawer-categories[2].config.categoryId', code: 'uuid' },
      { path: 'slots.drawer-categories[0].config.label', code: 'length' },
      { path: 'slots.rail', code: 'unknown-field' },
      { path: 'slots', code: 'type' },
    ]);
    expect(rows).toEqual({
      [errorKey('drawer-categories', 2, 'categoryId')]: 'invalid',
      [errorKey('drawer-categories', 0, 'label')]: 'too-long',
    });
    expect(other).toEqual(['slots.rail:unknown-field', 'slots:type']);
  });
});

describe('moved', () => {
  it('swaps with the neighbour and stays put at the ends', () => {
    expect(moved([1, 2, 3], 1, -1)).toEqual([2, 1, 3]);
    expect(moved([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moved([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });
});
