import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type {
  TypeLanguageWords,
  TypeLanguageWordsSource,
} from '../../application/ports/type-language-words';
import type { CertificationTypeCode } from '../../domain/claim-types';
import { isCertificationTypeCode } from '../../domain/type-revision';
import { DEFAULT_TYPE_SEED_DIR } from './file-type-seed';

const DEFAULT_WORDS_DIR = path.join(DEFAULT_TYPE_SEED_DIR, 'languages');

const text = z.string().min(1).max(500);
const file = z.strictObject({
  language: z.string().regex(/^[a-z]{2,3}$/),
  /** Which model wrote the words, and in which run. */
  model: text,
  run: text,
  types: z.record(
    z.string().refine(isCertificationTypeCode),
    z.strictObject({ name: text, customerDescription: text, claimTerms: z.array(text).min(1) }),
  ),
});

/** A file that is malformed or named for another language: the start-up stops. */
export class TypeLanguageWordsError extends Error {}

/** Reads every `<language>.json` once; the revision rules are checked by the use case that writes them. */
export class FileTypeLanguageWords implements TypeLanguageWordsSource {
  readonly #byLanguage = new Map<string, ReadonlyMap<CertificationTypeCode, TypeLanguageWords>>();

  constructor(directory: string = DEFAULT_WORDS_DIR) {
    for (const name of readdirSync(directory).filter((entry) => entry.endsWith('.json'))) {
      const parsed = file.safeParse(JSON.parse(readFileSync(path.join(directory, name), 'utf8')));
      if (!parsed.success) throw new TypeLanguageWordsError(`${name}: ${parsed.error.message}`);
      if (path.basename(name, '.json') !== parsed.data.language) {
        throw new TypeLanguageWordsError(`${name}: names language ${parsed.data.language}`);
      }
      this.#byLanguage.set(
        parsed.data.language,
        new Map(
          Object.entries(parsed.data.types).map(([code, words]) => [
            code as CertificationTypeCode,
            words,
          ]),
        ),
      );
    }
  }

  words(language: string): ReadonlyMap<CertificationTypeCode, TypeLanguageWords> | null {
    return this.#byLanguage.get(language) ?? null;
  }
}
