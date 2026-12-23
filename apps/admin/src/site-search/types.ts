// The site search settings of the Market (apps/api storefront module, `storefront/admin/
// search-settings`): the popular searches. The checks here are the API's own, made first so that a
// mistake is said next to the field; the API checks everything again.

export const SEARCH_SETTINGS_VIEW_PERMISSION = 'storefront.search-settings.view';
export const SEARCH_SETTINGS_MANAGE_PERMISSION = 'storefront.search-settings.manage';

export const SEARCH_SETTINGS_PATH = 'storefront/admin/search-settings';
export const SITE_SEARCH_HREF = '/settings/storefront/site-search';

export const MAX_POPULAR = 12;
export const WORD_MIN = 2;
export const WORD_MAX = 40;

export type PopularEntry =
  | { readonly kind: 'word'; readonly text: string }
  | { readonly kind: 'category'; readonly id: string };

export interface SearchCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  /** Buyers can open it now: switched on, with products on sale. */
  readonly inMenu: boolean;
}

export interface SearchSettingsAnswer {
  /** 0 before the first save. */
  readonly version: number;
  readonly changedAt: string | null;
  readonly popular: readonly PopularEntry[];
  /** The places in the list, from 1, of words that hold a blocked word (a warning). */
  readonly blockedPlaces: readonly number[];
  /** The site's category tree, parents first; null when it could not be read. */
  readonly categories: readonly SearchCategory[] | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function entryOf(value: unknown): PopularEntry | null {
  if (!isRecord(value)) return null;
  if (value['kind'] === 'word' && typeof value['text'] === 'string') {
    return { kind: 'word', text: value['text'] };
  }
  return value['kind'] === 'category' && typeof value['id'] === 'string'
    ? { kind: 'category', id: value['id'] }
    : null;
}

function categoryOf(value: unknown): SearchCategory | null {
  if (!isRecord(value)) return null;
  const { id, parentId, name, inMenu } = value;
  return typeof id === 'string' && typeof name === 'string'
    ? {
        id,
        name,
        parentId: typeof parentId === 'string' ? parentId : null,
        inMenu: inMenu === true,
      }
    : null;
}

/** The answer checked; null when it is not one, so a save never drops what could not be read. */
export function searchSettingsAnswerOf(value: unknown): SearchSettingsAnswer | null {
  if (!isRecord(value) || !Number.isInteger(value['version'])) return null;
  const document = value['document'];
  if (!isRecord(document) || !Array.isArray(document['popular'])) return null;
  const popular = (document['popular'] as unknown[]).map(entryOf);
  if (popular.some((entry) => entry === null)) return null;
  const entries = popular as PopularEntry[];
  const paths: unknown[] = Array.isArray(value['blockedFields']) ? value['blockedFields'] : [];
  const categories = value['categories'];
  return {
    version: value['version'] as number,
    changedAt: typeof value['changedAt'] === 'string' ? value['changedAt'] : null,
    popular: entries,
    blockedPlaces: entries.flatMap((_, index) =>
      paths.includes(`popular[${index}].text`) ? [index + 1] : [],
    ),
    categories: Array.isArray(categories)
      ? (categories as unknown[]).map(categoryOf).filter((row) => row !== null)
      : null,
  };
}

/** A zero-width non-joiner or joiner, as a Persian or Arabic word writes its half-space. */
const JOINERS = /[\u200C\u200D]/gu;
/**
 * A joiner between two letters or digits (`۲۴\u200Cساعته`); the server has the last word on
 * which scripts may join.
 */
const JOINER_IN_WORD = /(?<=[\p{L}\p{N}]\p{M}*)[\u200C\u200D](?=[\p{L}\p{N}])/gu;

/**
 * One key per entry a buyer would see as the same; safe in an attribute selector. A word typed
 * with and without its half-space is one entry, as the server counts it.
 */
export const keyOf = (entry: PopularEntry): string =>
  entry.kind === 'word'
    ? `word:${encodeURIComponent(entry.text.replace(JOINERS, '').toLowerCase())}`
    : `category:${entry.id}`;

export const sameList = (a: readonly PopularEntry[], b: readonly PopularEntry[]): boolean =>
  a.length === b.length &&
  a.every((entry, index) => {
    const other = b[index]!;
    return entry.kind === 'word'
      ? other.kind === 'word' && other.text === entry.text
      : other.kind === 'category' && other.id === entry.id;
  });

export type WordProblem = 'required' | 'short' | 'long' | 'characters' | 'duplicate' | 'full';

/** A typed word as it is stored, or why it cannot be added to the list. */
export function wordOf(
  typed: string,
  list: readonly PopularEntry[],
): { readonly word: string } | { readonly problem: WordProblem; readonly word: string } {
  const word = typed.normalize('NFC').replace(/\s+/gu, ' ').trim();
  const length = Array.from(word).length;
  if (length === 0) return { word, problem: 'required' };
  if (length < WORD_MIN) return { word, problem: 'short' };
  if (length > WORD_MAX) return { word, problem: 'long' };
  // Markup, hidden characters (a half-space inside a word is not one), or signs only.
  const shown = word.replace(JOINER_IN_WORD, '');
  if (/[<>\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u.test(shown) || !/[\p{L}\p{N}]/u.test(word)) {
    return { word, problem: 'characters' };
  }
  const key = keyOf({ kind: 'word', text: word });
  const twin = list.find((entry) => keyOf(entry) === key);
  if (twin?.kind === 'word') return { word: twin.text, problem: 'duplicate' };
  return list.length >= MAX_POPULAR ? { word, problem: 'full' } : { word };
}

/** "Fresh food › Bakery": a category with the names above it. */
export function categoryPaths(
  categories: readonly SearchCategory[],
): ReadonlyMap<string, string[]> {
  const byId = new Map(categories.map((row) => [row.id, row]));
  return new Map(
    categories.map((row) => {
      const path: string[] = [];
      const seen = new Set<string>();
      for (
        let at: SearchCategory | undefined = row;
        at !== undefined && !seen.has(at.id);
        at = at.parentId === null ? undefined : byId.get(at.parentId)
      ) {
        seen.add(at.id);
        path.unshift(at.name);
      }
      return [row.id, path];
    }),
  );
}
