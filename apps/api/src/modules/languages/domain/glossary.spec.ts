import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasClaimWord, hasClaimWordIn } from '@mondapac/shared-kernel';
import { SUPPORTED_LANGUAGES } from './supported-languages';

// The translation glossary (packages/translation-kit/glossary) against what only the API knows: the
// registry of languages and the claim words. A glossary word that reads as a claim would make every
// text that uses it a refused draft.

const FOLDER = path.resolve(__dirname, '../../../../../../packages/translation-kit/glossary');
const TRANSLATED = SUPPORTED_LANGUAGES.map(({ code }) => code).filter((code) => code !== 'en');

it.each(TRANSLATED)('the glossary of %s adds no claim word', (language) => {
  const entries = JSON.parse(readFileSync(path.join(FOLDER, `${language}.json`), 'utf8')) as Record<
    string,
    string[]
  >;
  const claims = Object.entries(entries).filter(
    ([term, words]) => !hasClaimWord(term) && words.some((word) => hasClaimWordIn(language, word)),
  );
  expect(claims).toEqual([]);
});
