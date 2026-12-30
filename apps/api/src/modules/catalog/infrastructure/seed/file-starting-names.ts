import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { MarketContext } from '@mondapac/shared-kernel';
import { z } from 'zod';
import type { StartingNames, StartingNamesSource } from '../../application/ports/starting-names';
import { CatalogSeedFileError, DEFAULT_CATALOG_SEED_DIR } from './file-catalog-seed';

/** The names of the catalog seed in other languages: `<MARKET>.<language>.json`. */
export const DEFAULT_STARTING_NAMES_DIR = path.join(DEFAULT_CATALOG_SEED_DIR, 'names');

const text = z.string().min(1).max(512);
const name = z.strictObject({ english: text, name: text });
const file = z.strictObject({
  market: z.string().regex(/^[A-Z][A-Z0-9_]{1,7}$/u),
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})*$/u),
  /** Who wrote the words: a model, in a named run. */
  model: text,
  run: text,
  categories: z.record(
    z.string(),
    name.extend({ englishDescription: text.optional(), description: text.optional() }),
  ),
  attributes: z.record(z.string(), name),
  values: z.record(
    z.string(),
    z.record(z.string(), z.strictObject({ english: text.optional(), label: text })),
  ),
  /**
   * Attributes whose name and values stay in English for now: what a buyer with an allergy or a diet reads
   * waits until the English word stands beside a translation that no person has checked.
   */
  held: z.array(z.string()),
  /** What a specialist human translator should look at later. */
  review: z.array(z.string()),
});

/**
 * Reads the files once, at boot: a file that is malformed or named for another Market or language
 * stops the start-up, as a catalog seed does. A missing directory is no names.
 */
export class FileStartingNamesSource implements StartingNamesSource {
  readonly #byMarket = new Map<string, StartingNames[]>();

  constructor(directory: string = DEFAULT_STARTING_NAMES_DIR) {
    for (const fileName of filesOf(directory)) {
      let content: unknown;
      try {
        content = JSON.parse(readFileSync(path.join(directory, fileName), 'utf8'));
      } catch {
        throw new CatalogSeedFileError(`Names file ${fileName} cannot be read as JSON`);
      }
      const parsed = file.safeParse(content);
      if (!parsed.success || `${parsed.data.market}.${parsed.data.language}.json` !== fileName) {
        throw new CatalogSeedFileError(`Names file ${fileName} is invalid or has another name`);
      }
      const { market, language, categories, attributes, values, held } = parsed.data;
      const given = <T>(entries: Readonly<Record<string, T>>) =>
        Object.entries(entries).filter(([code]) => !held.includes(code));
      const names: StartingNames = {
        language,
        categories: new Map(
          Object.entries(categories).map(([slug, entry]) => [
            slug,
            {
              english: entry.english,
              text: entry.name,
              description:
                entry.description === undefined || entry.englishDescription === undefined
                  ? null
                  : { english: entry.englishDescription, text: entry.description },
            },
          ]),
        ),
        attributes: new Map(
          given(attributes).map(([code, entry]) => [
            code,
            { english: entry.english, text: entry.name },
          ]),
        ),
        values: new Map(
          given(values).map(([code, labels]) => [
            code,
            new Map(
              Object.entries(labels).map(([value, entry]) => [
                value,
                { english: entry.english ?? null, text: entry.label },
              ]),
            ),
          ]),
        ),
      };
      this.#byMarket.set(market, [...(this.#byMarket.get(market) ?? []), names]);
    }
  }

  forMarket(market: Pick<MarketContext, 'marketId'>): readonly StartingNames[] {
    return this.#byMarket.get(market.marketId) ?? [];
  }
}

function filesOf(directory: string): readonly string[] {
  try {
    return readdirSync(directory)
      .filter((entry) => entry.endsWith('.json'))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
