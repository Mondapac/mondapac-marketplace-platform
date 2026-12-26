import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import {
  fileQuery,
  filesFor,
  holdsAiDrafts,
  problemOf,
  textsIn,
  type FilePart,
} from './file-model.ts';

const PARTS: readonly FilePart[] = [
  { kind: 'site', area: 'cart', texts: 40 },
  { kind: 'site', area: 'savedItems', texts: 12 },
  { kind: 'site', area: null, texts: 3 },
  { kind: 'email', area: 'cart', texts: 7 },
];

describe('the parts of the translator file', () => {
  it('counts a place with its texts of no known area, and one area alone', () => {
    expect(textsIn(PARTS, 'site', '')).toBe(55);
    expect(textsIn(PARTS, 'site', 'cart')).toBe(40);
    expect(textsIn(PARTS, 'page', '')).toBe(0);
  });

  it('takes one file up to the limit and one more above it', () => {
    expect([0, 1, 5000, 5001, 10_001].map((texts) => filesFor(texts, 5000))).toEqual([
      1, 1, 1, 2, 3,
    ]);
  });

  it('always names the place, and the area only when one is chosen', () => {
    const choice = { language: 'fa', kind: 'site', part: 1 };
    expect(fileQuery({ ...choice, area: '' })).toBe('language=fa&kind=site&part=1');
    expect(fileQuery({ ...choice, area: 'cart', part: 2 })).toBe(
      'language=fa&kind=site&area=cart&part=2',
    );
  });
});

describe('a refused upload', () => {
  it('has words for every problem it can name', () => {
    const failures = [
      { status: 413, code: 'file.too-large' },
      { status: 400, code: 'file.unsupported-type' },
      { status: 400, code: 'file.no-rows' },
      { status: 400, code: 'file.sheet-not-found' },
      { status: 400, code: 'file.formula-cell' },
      { status: 400, code: 'file.formula-cell', details: { rowNumber: 4 } },
      { status: 400, code: 'file.cell-too-long' },
      { status: 400, code: 'file.too-many-rows' },
      { status: 400, code: 'translations.columns-invalid', details: { columns: ['Key'] } },
      {
        status: 400,
        code: 'translations.columns-invalid',
        details: { columns: ['Check', 'Details', 'Model', 'Run', 'AI draft: Persian'] },
      },
      { status: 400, code: 'file.unreadable' },
      { status: 404, code: 'languages.not-found' },
      { status: 503, code: 'file.busy' },
      { status: 403, code: 'request.csrf' },
      { status: 403, code: 'access.denied' },
      { status: 502, code: 'unknown' },
    ];
    const words = new Set(Object.keys(messages.translations.file.problem));
    for (const failure of failures) {
      for (const saving of [true, false]) {
        const { key } = problemOf(failure, saving);
        expect(words.has(key), `${failure.code}: ${key}`).toBe(true);
      }
    }
  });

  it('takes a file for AI drafts only when nothing but the column of the language is missing', () => {
    const lacks = (...columns: string[]) =>
      ({ status: 400, code: 'translations.columns-invalid', details: { columns } }) as never;
    expect(holdsAiDrafts(lacks('Persian'), 'Persian')).toBe(true);
    expect(holdsAiDrafts(lacks('Key', 'Persian'), 'Persian')).toBe(false);
    expect(holdsAiDrafts({ status: 400, code: 'file.no-rows' }, 'Persian')).toBe(false);
    // One lost column of a real file of AI drafts is named, not called another kind of file.
    expect(problemOf(lacks('Model'), false)).toMatchObject({ key: 'columns', columns: 'Model' });
  });

  it('says part of the file may be saved only when the save itself stopped', () => {
    const lost = { status: 502, code: 'unknown' } as never;
    expect(problemOf(lost, true)).toEqual({ key: 'stopped', again: true });
    expect(problemOf(lost, false)).toEqual({ key: 'unavailable', again: true });
  });
});
