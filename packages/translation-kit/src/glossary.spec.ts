import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Glossary, GlossaryTerm } from './draft-checks';
import { CERTIFICATE_NAMES } from './human-review';

// The glossary files (docs/modules/languages/drafts.md): complete, and free of what a translation may
// not hold. The claim words of the entries are checked by the API's test, which has the word lists.

const FOLDER = path.join(__dirname, '../glossary');
const read = (name: string): unknown => JSON.parse(readFileSync(path.join(FOLDER, name), 'utf8'));
const { terms, certificateNames } = read('terms.json') as Pick<
  Glossary,
  'terms' | 'certificateNames'
>;
const languages = readdirSync(FOLDER).filter((name) => name !== 'terms.json');

it('holds each term once', () => {
  const names = terms.map(({ term }: GlossaryTerm) => term.toLowerCase());
  expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
});

it('leaves the names of certificate types to people', () => {
  expect(certificateNames).toEqual(CERTIFICATE_NAMES);
  expect(terms.filter(({ term }) => certificateNames.includes(term))).toEqual([]);
});

it('writes the certificate names in Persian as the owner chose them', () => {
  const fa = read('fa.json') as Record<string, unknown>;
  expect(certificateNames.map((name) => fa[name])).toEqual([
    ['حلال'],
    ['کوشر'],
    ['وگن'],
    ['ارگانیک'],
  ]);
});

it.each(languages)('%s translates every term, and nothing else', (name) => {
  const entries = read(name) as Record<string, unknown>;
  // The name of a certificate type stands here once a person has chosen its word.
  const translated = Object.keys(entries).filter((term) => !certificateNames.includes(term));
  expect(translated.sort()).toEqual(terms.map(({ term }) => term).sort());
  for (const [term, words] of Object.entries(entries)) {
    if (!Array.isArray(words) || words.length === 0) throw new Error(`${term}: no translation`);
    for (const word of words as unknown[]) {
      if (typeof word !== 'string' || word === '' || word !== word.trim().normalize('NFC')) {
        throw new Error(`${term}: "${String(word)}" is empty, untrimmed or not NFC`);
      }
      // Bidi and control letters, digits that are not Latin, and signs of a message.
      if (/[\p{Bidi_Control}\p{Cc}{}<>#]|(?![0-9])\p{Nd}/u.test(word)) {
        throw new Error(`${term}: "${word}" holds a sign that a glossary entry may not`);
      }
    }
  }
});
