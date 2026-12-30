import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { AI_SOURCE_NAME, DRAFT_DOUBTS } from '@mondapac/translation-kit';
import { z } from 'zod';
import type {
  LanguageSeedSource,
  MarketLanguageSeed,
  SeededText,
  SeededTexts,
} from '../application/ports/language-seed';
import { OWNER_ORDER_NAME } from '../domain/owner-order';
import { SUPPORTED_LANGUAGE_CODES } from '../domain/supported-languages';
import { LANGUAGE_SURFACES, PANEL_SURFACES } from '../domain/surfaces';
import { KEY_KINDS, type KeyKind } from '../domain/translation';

/**
 * The starting languages (`config/language-seed`): `<MARKET>.json` names the owner's order, the check of the
 * pages and the languages; `texts/<language>.<kind>.json` holds the texts that a model wrote for the release.
 */
export const DEFAULT_LANGUAGE_SEED_DIR = path.resolve(
  __dirname,
  '../../../../../../config/language-seed',
);

const name = z.string().regex(OWNER_ORDER_NAME);
const language = z.enum(SUPPORTED_LANGUAGE_CODES);
const instant = z.iso.datetime();
const marketFile = z.strictObject({
  $comment: z.string().optional(),
  market: z.string(),
  order: z.strictObject({
    name,
    givenAt: instant,
    /** The owner's own words, as they gave them. */
    words: z.array(z.string().min(1).max(1000)).min(1),
    covers: z.string().min(1).max(1000),
    /**
     * The owner's words that let the languages of the site go live before the legal pages are published and
     * signed; null keeps the publish gate as it is for an admin.
     */
    beforeLegalPages: z.string().min(1).max(1000).nullable(),
  }),
  releaseCheck: z
    .strictObject({
      name,
      at: instant,
      /** Who looked at what, in words: no person of the Market did. */
      how: z.string().min(1).max(2000),
      panels: z.array(z.strictObject({ language, surface: z.enum(PANEL_SURFACES) })),
    })
    .nullable(),
  languages: z
    .array(z.strictObject({ language, surfaces: z.array(z.enum(LANGUAGE_SURFACES)).min(1) }))
    .min(1),
});

const fingerprint = z.string().regex(/^[0-9a-f]{12}$/u);
const text = z.string().min(1).max(20_000);
const textsFile = z.strictObject({
  language,
  kind: z.enum(KEY_KINDS),
  sources: z.array(
    z.strictObject({
      model: z.string().regex(AI_SOURCE_NAME),
      run: z.string().regex(AI_SOURCE_NAME),
      /** By the fingerprint of the English: every key with that English. */
      texts: z.record(fingerprint, text),
      /** Keys whose words differ from the other keys with the same English. */
      keys: z.record(z.string(), z.tuple([fingerprint, text])),
    }),
  ),
  /** What the checks and the second reading doubted, by fingerprint or key. */
  doubts: z.record(z.string(), z.array(z.enum(DRAFT_DOUBTS)).min(1)),
  /** What a specialist human translator should look at later, by fingerprint or key. */
  review: z.array(z.string()),
});

/** A seed file that cannot be used: the file's name and what is wrong, never a text. */
export class LanguageSeedFileError extends Error {
  override readonly name = 'LanguageSeedFileError';
}

export class FileLanguageSeedSource implements LanguageSeedSource {
  constructor(private readonly directory: string = DEFAULT_LANGUAGE_SEED_DIR) {}

  forMarket(market: Pick<MarketContext, 'marketId'>): MarketLanguageSeed | null {
    const file = `${market.marketId}.json`;
    const raw = this.read(file);
    if (raw === null) return null;
    const parsed = marketFile.safeParse(raw);
    if (!parsed.success || parsed.data.market !== market.marketId) {
      throw new LanguageSeedFileError(`${file} is invalid or not for ${market.marketId}`);
    }
    const { order, releaseCheck, languages } = parsed.data;
    return {
      order: order.name,
      beforeLegalPages: order.beforeLegalPages !== null,
      releaseCheck:
        releaseCheck === null
          ? null
          : {
              name: releaseCheck.name,
              at: Temporal.Instant.from(releaseCheck.at),
              panels: releaseCheck.panels,
            },
      languages,
    };
  }

  texts(code: string, kind: KeyKind): SeededTexts {
    const file = `texts/${code}.${kind}.json`;
    const raw = this.read(file);
    if (raw === null) return { find: () => null };
    const parsed = textsFile.safeParse(raw);
    if (!parsed.success || parsed.data.language !== code || parsed.data.kind !== kind) {
      throw new LanguageSeedFileError(`${file} is invalid or not for ${code} and ${kind}`);
    }
    const { sources, doubts } = parsed.data;
    const review = new Set(parsed.data.review);
    const byEnglish = new Map<string, SeededText>();
    const byKey = new Map<string, SeededText & { readonly fingerprint: string }>();
    for (const { model, run, texts, keys } of sources) {
      for (const [id, words] of Object.entries(texts)) {
        byEnglish.set(id, {
          text: words,
          model,
          run,
          doubts: doubts[id] ?? [],
          review: review.has(id),
        });
      }
      for (const [key, [id, words]] of Object.entries(keys)) {
        byKey.set(key, {
          text: words,
          model,
          run,
          doubts: doubts[key] ?? [],
          review: review.has(key),
          fingerprint: id,
        });
      }
    }
    return {
      find(key, id) {
        const own = byKey.get(key);
        return own?.fingerprint === id ? own : (byEnglish.get(id) ?? null);
      },
    };
  }

  private read(file: string): unknown {
    let content: string;
    try {
      content = readFileSync(path.join(this.directory, file), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(content) as unknown;
    } catch {
      throw new LanguageSeedFileError(`${file} cannot be read as JSON`);
    }
  }
}
