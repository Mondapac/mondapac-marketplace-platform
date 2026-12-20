import type { Id } from '@mondapac/shared-kernel';
import {
  ACTIVITY_CHECKLIST_MAX,
  parseActivityContent,
  settleChecklist,
  suggestActivityCode,
  isActivityCode,
  tidyActivityText,
} from './business-activity';

const LOCALES = { required: 'en', supported: ['en', 'ar', 'fa'] };
const CATEGORY = '01990000-0000-7000-8000-000000000001';

describe('parseActivityContent', () => {
  it('accepts the required name with optional ones, a description and categories', () => {
    const result = parseActivityContent(
      {
        names: { en: '  Butcher  shop ', ar: 'جزار' },
        description: ' Fresh meat ',
        categoryIds: [CATEGORY],
      },
      LOCALES,
    );

    expect(result).toEqual({
      ok: true,
      value: {
        names: [
          { locale: 'ar', name: 'جزار' },
          { locale: 'en', name: 'Butcher shop' },
        ],
        description: 'Fresh meat',
        categoryIds: [CATEGORY],
        reviewChecklist: null,
      },
    });
  });

  it('requires the name of the required locale; an empty one counts as missing', () => {
    for (const names of [{}, { ar: 'جزار' }, { en: '   ' }]) {
      const result = parseActivityContent({ names }, LOCALES);
      expect(result).toEqual({ ok: false, error: [{ path: 'names.en', code: 'required' }] });
    }
  });

  it('refuses unsupported locales, wrong types, long and hidden-character names', () => {
    const result = parseActivityContent(
      {
        names: { en: 'Grocery', de: 'Lebensmittel', ar: 7, fa: 'a'.repeat(81) },
      },
      LOCALES,
    );

    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'names.ar', code: 'type' },
        { path: 'names.de', code: 'locale-unsupported' },
        { path: 'names.fa', code: 'too-long' },
      ],
    });
    expect(parseActivityContent({ names: { en: 'A​B' } }, LOCALES)).toEqual({
      ok: false,
      error: [{ path: 'names.en', code: 'chars' }],
    });
  });

  it('refuses the same name in two locales of one activity', () => {
    const result = parseActivityContent({ names: { en: 'Deli', ar: 'deli' } }, LOCALES);

    expect(result.ok).toBe(false);
  });

  it('judges the description and the category list', () => {
    const result = parseActivityContent(
      {
        names: { en: 'Grocery' },
        description: 'x'.repeat(301),
        categoryIds: [CATEGORY, CATEGORY, 'nope', 4],
      },
      LOCALES,
    );

    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'description', code: 'too-long' },
        { path: 'categoryIds.1', code: 'duplicate' },
        { path: 'categoryIds.2', code: 'format' },
        { path: 'categoryIds.3', code: 'format' },
      ],
    });
  });

  it('treats an absent or blank description and an absent category list as empty', () => {
    expect(parseActivityContent({ names: { en: 'Grocery' }, description: '  ' }, LOCALES)).toEqual({
      ok: true,
      value: {
        names: [{ locale: 'en', name: 'Grocery' }],
        description: null,
        categoryIds: [],
        reviewChecklist: null,
      },
    });
  });
});

describe('review checklist (phase 5)', () => {
  const ITEM = '01990000-0000-7000-8000-00000000c001' as Id<'ActivityChecklistItem'>;
  const parse = (reviewChecklist: unknown, isBlocked?: (text: string) => boolean) =>
    parseActivityContent({ names: { en: 'Butcher' }, reviewChecklist }, LOCALES, isBlocked);

  it('reads items in order, tidies their text and keeps given ids', () => {
    const result = parse([
      { id: ITEM, text: '  Food   business registration seen ' },
      { text: 'Cold room' },
    ]);

    expect(result.ok && result.value.reviewChecklist).toEqual([
      { id: ITEM, text: 'Food business registration seen' },
      { id: null, text: 'Cold room' },
    ]);
  });

  it('treats an absent or null checklist as not given', () => {
    expect(parse(undefined)).toMatchObject({ ok: true, value: { reviewChecklist: null } });
    expect(parse(null)).toMatchObject({ ok: true, value: { reviewChecklist: null } });
  });

  it('refuses bad shapes, blank, long, hidden-character, repeated texts and ids', () => {
    expect(parse('x')).toEqual({
      ok: false,
      error: [{ path: 'reviewChecklist', code: 'type' }],
    });
    expect(
      parse(Array.from({ length: ACTIVITY_CHECKLIST_MAX + 1 }, (_, i) => ({ text: `c${i}` }))),
    ).toEqual({
      ok: false,
      error: [{ path: 'reviewChecklist', code: 'too-many' }],
    });
    const result = parse([
      'text',
      { text: ' ' },
      { text: 'x'.repeat(121) },
      { text: 'a\u200bb' },
      { id: 'nope', text: 'B' },
      { id: ITEM, text: 'C' },
      { id: ITEM, text: 'D' },
      { text: 'c' },
      { text: 'E', note: 'x' },
      { text: 7 },
    ]);
    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'reviewChecklist.0', code: 'type' },
        { path: 'reviewChecklist.1.text', code: 'required' },
        { path: 'reviewChecklist.2.text', code: 'too-long' },
        { path: 'reviewChecklist.3.text', code: 'chars' },
        { path: 'reviewChecklist.4.id', code: 'format' },
        { path: 'reviewChecklist.6.id', code: 'duplicate' },
        { path: 'reviewChecklist.7.text', code: 'duplicate' },
        { path: 'reviewChecklist.8.note', code: 'unknown' },
        { path: 'reviewChecklist.9.text', code: 'type' },
      ],
    });
  });

  it("refuses an item with a term of the Market's content filter", () => {
    expect(parse([{ text: 'ok' }, { text: 'bad word' }], (t) => t.includes('bad'))).toEqual({
      ok: false,
      error: [{ path: 'reviewChecklist.1.text', code: 'blocked-term' }],
    });
  });

  it('keeps known ids and numbers new or unknown items', () => {
    const fresh = '01990000-0000-7000-8000-00000000c099' as Id<'ActivityChecklistItem'>;
    const other = '01990000-0000-7000-8000-00000000c002' as Id<'ActivityChecklistItem'>;

    expect(
      settleChecklist(
        [
          { id: ITEM, text: 'Kept, reworded' },
          { id: other, text: 'Unknown id' },
          { id: null, text: 'New' },
        ],
        [{ id: ITEM, text: 'Kept' }],
        () => fresh,
      ),
    ).toEqual([
      { id: ITEM, text: 'Kept, reworded' },
      { id: fresh, text: 'Unknown id' },
      { id: fresh, text: 'New' },
    ]);
  });
});

describe('activity codes', () => {
  it('derives a lower case ASCII code from a name', () => {
    expect(suggestActivityCode('Fresh & Frozen Café')).toBe('fresh-frozen-cafe');
    expect(suggestActivityCode('جزار')).toBe('activity');
    expect(suggestActivityCode('a'.repeat(60))).toHaveLength(40);
  });

  it('accepts only hyphen-joined lower case words', () => {
    expect(isActivityCode('butcher')).toBe(true);
    expect(isActivityCode('fresh-meat-2')).toBe(true);
    expect(isActivityCode('Butcher')).toBe(false);
    expect(isActivityCode('-x')).toBe(false);
    expect(isActivityCode('a'.repeat(41))).toBe(false);
    expect(isActivityCode(5)).toBe(false);
  });

  it('tidies inner whitespace', () => {
    expect(tidyActivityText('  a \n b  ')).toBe('a b');
  });
});
