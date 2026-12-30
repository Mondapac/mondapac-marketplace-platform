import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fingerprintOf, recheckDraft } from '@mondapac/translation-kit';
import { MANIFEST } from '@mondapac/translation-kit/manifest';
import { judgeSave } from '../application/judge';
import { supportedLanguage } from '../domain/supported-languages';
import { kindsOfSurface } from '../domain/surfaces';
import { FileLanguageSeedSource, LanguageSeedFileError } from './file-language-seed';

// The checked-in starting languages (`config/language-seed`): the file of the Market and every text for
// today's English pass the checks that the worker makes, so that a text it would refuse fails here.

const AU = { marketId: 'AU' } as never;

function directoryWith(files: Readonly<Record<string, string>>): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'language-seed-'));
  mkdirSync(path.join(directory, 'texts'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(directory, name), content);
  }
  return directory;
}

describe('the checked-in starting languages', () => {
  const source = new FileLanguageSeedSource();
  const seed = source.forMarket(AU)!;

  it('are Persian, Arabic, Chinese and Hindi, with the admin panel in two of them', () => {
    expect(seed.languages).toEqual([
      { language: 'fa', surfaces: ['site', 'seller-panel', 'admin-panel'] },
      { language: 'ar', surfaces: ['site', 'seller-panel', 'admin-panel'] },
      { language: 'zh', surfaces: ['site', 'seller-panel'] },
      { language: 'hi', surfaces: ['site', 'seller-panel'] },
    ]);
  });

  it('start no other Market', () => {
    expect(source.forMarket({ marketId: 'ZZ' } as never)).toBeNull();
  });

  it('hold every text of the default footer, which buyers see on a new installation', () => {
    const file = path.resolve(
      __dirname,
      '../../../../../../config/storefront-footer-defaults/AU.json',
    );
    const { trustBar, about, columns } = (
      JSON.parse(readFileSync(file, 'utf8')) as {
        document: {
          trustBar: { items: { title: string; shortTitle: string; text: string }[] };
          about: { text: string };
          columns: { title: string; links: { label: string }[] }[];
        };
      }
    ).document;
    const english = [
      ...trustBar.items.flatMap(({ title, shortTitle, text }) => [title, shortTitle, text]),
      about.text,
      ...columns.flatMap(({ title, links }) => [title, ...links.map(({ label }) => label)]),
    ];
    for (const { language } of seed.languages) {
      const texts = source.texts(language, 'page');
      const missing = english.filter(
        // The English of a page is an ICU literal: its apostrophes are doubled.
        (text) => texts.find('page.footer', fingerprintOf(text.replaceAll("'", "''"))) === null,
      );
      expect([language, missing]).toEqual([language, []]);
    }
  });

  // One test per language and place, so that a long file is not one long test.
  it.each(
    seed.languages.flatMap(({ language, surfaces }) =>
      surfaces.flatMap((surface) =>
        kindsOfSurface(surface)
          // The English of a page is in the store alone.
          .filter((kind) => kind !== 'page')
          .map((kind) => [language, kind] as const),
      ),
    ),
  )('hold only texts that the checks let through: %s %s', (language, kind) => {
    const { pluralCategories } = supportedLanguage(language)!;
    const texts = source.texts(language, kind);
    const seen = new Set<string>();
    const refused: string[] = [];
    for (const { key, kind: its, english, fingerprint } of MANIFEST.keys) {
      if (its !== kind) continue;
      const seeded = texts.find(key, fingerprint);
      // The same words for the same English pass for every key, but for the mails, whose rules read the key.
      const once = kind === 'email' ? key : `${fingerprint}\n${seeded?.text}`;
      if (seeded === null || seen.has(once)) continue;
      seen.add(once);
      const judged = judgeSave({
        language,
        key,
        kind,
        english,
        text: seeded.text,
        pluralCategories,
        asDraft: false,
      });
      const { errors } = recheckDraft({ language, english, text: seeded.text });
      if (!judged.ok || errors.length > 0) {
        refused.push(`${key}: ${JSON.stringify([judged.ok ? [] : judged.error, errors])}`);
      }
    }
    expect(refused).toEqual([]);
  });
});

describe('a file of the starting languages', () => {
  const texts = (more: object = {}) =>
    JSON.stringify({
      language: 'fa',
      kind: 'site',
      sources: [
        {
          model: 'model-x',
          run: 'run-1',
          texts: { aaaaaaaaaaaa: 'یک', bbbbbbbbbbbb: 'دو' },
          keys: { 'a.b': ['aaaaaaaaaaaa', 'یکِ دیگر'] },
        },
      ],
      doubts: { 'a.b': ['claim'] },
      review: [],
      ...more,
    });

  it('gives a key its own words, and every other key those of its English', () => {
    const source = new FileLanguageSeedSource(directoryWith({ 'texts/fa.site.json': texts() }));
    const found = source.texts('fa', 'site');
    expect(found.find('a.b', 'aaaaaaaaaaaa')).toMatchObject({
      text: 'یکِ دیگر',
      doubts: ['claim'],
    });
    expect(found.find('c.d', 'aaaaaaaaaaaa')).toMatchObject({ text: 'یک', doubts: [] });
    // The key's English moved: its own words were for the old one.
    expect(found.find('a.b', 'bbbbbbbbbbbb')).toMatchObject({ text: 'دو' });
    expect(found.find('a.b', 'cccccccccccc')).toBeNull();
    expect(source.texts('ar', 'site').find('a.b', 'aaaaaaaaaaaa')).toBeNull();
  });

  it.each([
    ['another language', texts({ language: 'ar' })],
    ['an unknown field', texts({ approvedBy: 'somebody' })],
    ['no JSON', '{'],
  ])('is refused with %s', (_name, content) => {
    const source = new FileLanguageSeedSource(directoryWith({ 'texts/fa.site.json': content }));
    expect(() => source.texts('fa', 'site')).toThrow(LanguageSeedFileError);
  });

  it('is refused for a Market that it does not name', () => {
    const source = new FileLanguageSeedSource(directoryWith({ 'AU.json': '{"market":"ZZ"}' }));
    expect(() => source.forMarket(AU)).toThrow(LanguageSeedFileError);
  });
});
