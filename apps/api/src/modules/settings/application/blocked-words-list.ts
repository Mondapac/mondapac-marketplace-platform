import { ok, parsePlainText } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  IdGenerator,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { BlockedWordsSnapshot } from '../../../platform/content-filter/live-blocked-words';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { ReviewsBlockedWordAdded } from '../domain/audit';
import {
  DEFAULT_BLOCKED_WORD_CATEGORY,
  STARTER_BLOCKED_WORD_CATEGORIES,
} from '../domain/blocked-words';
import { BlockedWordsChanged, type BLOCKED_WORDS_CHANGES } from '../domain/events';
import type {
  BlockedWordCategoryRecord,
  BlockedWordRecord,
  BlockedWordRepository,
} from './ports/blocked-word.repository';
import type { MarketSettingRepository } from './ports/market-setting.repository';

// The Market's one live blocked words list (unified blocked words, phase 2; design sections 2
// and 3): its starter categories, its version, the snapshot every server holds, and the seed of
// the Market file's starter words. The words never leave this module except as the snapshot the
// platform's matchers read; no log, event or audit row carries one.

/** Words one request may add. */
export const MAX_WORDS_PER_ADD = 50;
/** Live words one Market may have in one language. */
export const MAX_WORDS_PER_LANGUAGE = 500;
const WORD_MIN = 2;
const WORD_MAX = 64;

/** An ISO 639 language code (2 or 3 lower-case letters) that Intl knows as a language. */
export function blockedWordLanguage(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[a-z]{2,3}$/.test(value)) return null;
  try {
    return Intl.getCanonicalLocales(value)[0] === value ? value : null;
  } catch {
    return null;
  }
}

/**
 * The stored form of a word: compatibility forms folded (NFKC), lower case, trimmed, inner spaces
 * single; 2 to 64 characters, no invisible or control character. Null when it is not a word.
 */
export function foldBlockedWord(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const folded = value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  const length = Array.from(folded).length;
  if (length < WORD_MIN || length > WORD_MAX) return null;
  return parsePlainText(folded).ok ? folded : null;
}

/** Makes the starter categories the Market lacks; answers every category of the Market. */
export async function ensureStarterCategories(
  deps: { readonly words: BlockedWordRepository; readonly ids: IdGenerator },
  market: MarketContext,
  at: Temporal.Instant,
): Promise<readonly BlockedWordCategoryRecord[]> {
  const known = await deps.words.categories(market);
  const missing = STARTER_BLOCKED_WORD_CATEGORIES.filter(
    (starter) => !known.some((row) => row.code === starter.code),
  );
  if (missing.length === 0) return known;
  await deps.words.addStarterCategories(
    market,
    missing.map((starter) => ({
      id: deps.ids.next<'BlockedWordCategory'>(),
      code: starter.code,
      names: starter.names,
      actions: starter.actions,
      at,
    })),
  );
  return deps.words.categories(market);
}

/**
 * Moves the list version on and writes `settings.blocked-words-changed.v1` with it, in the
 * change's unit (the caller holds the page lock).
 */
export async function markListChanged(
  deps: {
    readonly words: BlockedWordRepository;
    readonly outbox: OutboxWriter;
    readonly ids: IdGenerator;
  },
  context: CallContext,
  at: Temporal.Instant,
  change: (typeof BLOCKED_WORDS_CHANGES)[number],
): Promise<void> {
  const list = await deps.words.bumpListVersion(
    context.market,
    at,
    deps.ids.next<'BlockedWordList'>(),
  );
  await deps.outbox.append(context, [
    BlockedWordsChanged.record({
      aggregateId: list.id,
      aggregateVersion: list.version,
      occurredAt: at,
      payload: { change },
    }),
  ]);
}

/** The version string of a snapshot: the list's id and version, or `none` before any change. */
export function snapshotVersion(list: { readonly id: string; readonly version: number } | null) {
  return list === null ? 'none' : `${list.id}:${list.version}`;
}

/** Reads the list version alone (one row), in a read-only unit. Throws when the store fails. */
export async function readListVersion(
  deps: { readonly unitOfWork: UnitOfWork; readonly words: BlockedWordRepository },
  market: MarketContext,
): Promise<string> {
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(snapshotVersion(await deps.words.listVersion(market))),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('settings: the blocked words list version could not be read');
  return read.value;
}

/**
 * The Market's list as the platform's matchers hold it: every live word with its category's actions,
 * at the list's version, in one read-only unit. Throws when the store fails (the caller keeps its
 * last snapshot).
 */
export async function loadBlockedWordsSnapshot(
  deps: { readonly unitOfWork: UnitOfWork; readonly words: BlockedWordRepository },
  market: MarketContext,
): Promise<BlockedWordsSnapshot> {
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      // One after the other: the unit's queries share one connection.
      const list = await deps.words.listVersion(market);
      const words = await deps.words.listLive(market);
      const categories = await deps.words.categories(market);
      const seeded = await deps.words.hasBaseWords(market);
      const byId = new Map(categories.map((category) => [category.id, category]));
      return ok({
        version: snapshotVersion(list),
        seeded,
        // The categories with their names, so a flag can name a word's category (phase 4).
        categories: categories.map((category) => ({ id: category.id, names: category.names })),
        words: words.map((row) => ({
          word: row.word,
          categoryId: row.categoryId,
          // A word always has a category (foreign key); a missing one reads as the strictest.
          actions: byId.get(row.categoryId)?.actions ?? {
            catalogue: 'refuse' as const,
            reviews: 'hold' as const,
            assistant: 'refuse' as const,
          },
        })),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('settings: the blocked words list could not be read');
  return read.value;
}

/** The Market file's starter list, as the seed reads it. */
export interface StarterWordList {
  readonly defaultLanguage: string;
  readonly terms: readonly string[];
  /** The language of a term not in the default language. */
  readonly termLanguages: Readonly<Record<string, string>>;
  /** The starter category code of a term not in {@link DEFAULT_BLOCKED_WORD_CATEGORY}. */
  readonly termCategories: Readonly<Record<string, string>>;
}

export interface SeedBlockedWordsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly words: BlockedWordRepository;
  readonly settings: MarketSettingRepository;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** The Market file's starter list (`contentFilter`), or null when the Market has none. */
  readonly starterWords: (market: MarketContext) => StarterWordList | null;
  readonly listChanged?: (market: MarketContext) => Promise<void>;
}

export interface SeededBlockedWords {
  readonly categoriesAdded: number;
  readonly wordsAdded: number;
}

/**
 * Seeds the Market's starter categories, and its starter words once (source `base`): only while the
 * Market has never had a starter word, so a starter word an admin removed is not seeded again.
 * Each word added is audited by its row id. Safe to run twice and concurrently (page lock).
 */
export async function seedBlockedWords(
  deps: SeedBlockedWordsDependencies,
  context: CallContext,
): Promise<Result<SeededBlockedWords, never>> {
  const now = deps.clock.now();
  const result = await deps.unitOfWork.run<SeededBlockedWords, never>(context.market, async () => {
    await deps.settings.lockPage(context.market, 'reviews');
    const before = (await deps.words.categories(context.market)).length;
    const categories = await ensureStarterCategories(deps, context.market, now);
    const categoriesAdded = categories.length - before;
    let wordsAdded = 0;
    const starter = deps.starterWords(context.market);
    if (starter !== null && !(await deps.words.hasBaseWords(context.market))) {
      const live = await deps.words.listLive(context.market);
      const perLanguage = new Map<string, number>();
      for (const row of live)
        perLanguage.set(row.language, (perLanguage.get(row.language) ?? 0) + 1);
      const fallback = categories.find((row) => row.code === DEFAULT_BLOCKED_WORD_CATEGORY);
      for (const term of starter.terms) {
        const word = foldBlockedWord(term);
        const language = blockedWordLanguage(
          starter.termLanguages[term] ?? starter.defaultLanguage,
        );
        const code = starter.termCategories[term] ?? DEFAULT_BLOCKED_WORD_CATEGORY;
        const category = categories.find((row) => row.code === code) ?? fallback;
        if (word === null || language === null || category === undefined) continue;
        const count = perLanguage.get(language) ?? 0;
        if (count >= MAX_WORDS_PER_LANGUAGE) continue;
        const record: BlockedWordRecord = {
          id: deps.ids.next<'ReviewsBlockedWord'>(),
          language,
          word,
          categoryId: category.id,
          source: 'base',
          note: null,
          addedAt: now,
          addedBy: null,
        };
        // A word an admin already listed in the language stays the admin's.
        if (!(await deps.words.addIfAbsent(context.market, record))) continue;
        await deps.audit.record(context, ReviewsBlockedWordAdded.entry(record.id, {}));
        perLanguage.set(language, count + 1);
        wordsAdded += 1;
      }
    }
    if (categoriesAdded > 0 || wordsAdded > 0) {
      await markListChanged(deps, context, now, 'seeded');
    }
    return ok({ categoriesAdded, wordsAdded });
  });
  if (result.ok && (result.value.categoriesAdded > 0 || result.value.wordsAdded > 0)) {
    try {
      await deps.listChanged?.(context.market);
    } catch {
      // The periodic refresh reads the list again.
    }
  }
  return result;
}
