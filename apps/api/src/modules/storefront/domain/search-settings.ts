import {
  at,
  isRecord,
  list,
  oneOf,
  problem,
  uuid,
  closedObject,
  withoutJoiners,
  type Problems,
} from './fields';
import { plain } from './link-fields';
import { menuLinkStatus, type MenuCategory } from './link-targets';

// The site search settings of a Market (Settings › Storefront › Site search, Menus upgrade design,
// section 8): one document that every search setting joins. Today it holds the popular searches: the
// words and categories offered in the search panel, on the search page and when nothing is found.
// A word is searched as it is; a category opens its own page. Pure.

export const SEARCH_SETTINGS_LIMITS = Object.freeze({ popular: 12, wordMin: 2, wordMax: 40 });

export const POPULAR_KINDS = ['word', 'category'] as const;

export type PopularSearch =
  | { readonly kind: 'word'; readonly text: string }
  | { readonly kind: 'category'; readonly id: string };

export interface SearchSettings {
  readonly popular: readonly PopularSearch[];
}

/** The settings of the document an admin changed, for the audit. */
export const SEARCH_SETTINGS_SECTIONS = ['popular'] as const;
export type SearchSettingsSection = (typeof SEARCH_SETTINGS_SECTIONS)[number];

/** Before the first save, and for a Market that had no popular list to copy. */
export const EMPTY_SEARCH_SETTINGS: SearchSettings = Object.freeze({ popular: [] });

/**
 * Two entries with one key are the same to a buyer: letter case, extra spaces and a zero-width
 * non-joiner or joiner (a Persian word typed with and without its half-space) do not count.
 */
const keyOf = (entry: PopularSearch): string =>
  entry.kind === 'word'
    ? `word:${withoutJoiners(entry.text).toLowerCase()}`
    : `category:${entry.id}`;

function wordOf(problems: Problems, path: string, value: unknown): string | null {
  // The spaces are made single first, so the limit counts what is stored.
  const typed = typeof value === 'string' ? value.replace(/\s+/gu, ' ') : value;
  const word = plain(problems, path, typed, SEARCH_SETTINGS_LIMITS.wordMax);
  if (word === null) return null;
  if (Array.from(word).length < SEARCH_SETTINGS_LIMITS.wordMin) {
    problem(problems, path, 'length');
    return null;
  }
  // A search of signs only finds nothing.
  if (!/[\p{L}\p{N}]/u.test(word)) {
    problem(problems, path, 'format');
    return null;
  }
  return word;
}

function entryOf(problems: Problems, path: string, value: unknown): PopularSearch | null {
  if (!isRecord(value)) {
    problem(problems, path, 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, POPULAR_KINDS);
  if (kind === null) return null;
  if (!closedObject(problems, path, value, ['kind', kind === 'word' ? 'text' : 'id'])) return null;
  if (kind === 'word') {
    const text = wordOf(problems, at(path, 'text'), value.text);
    return text === null ? null : { kind, text };
  }
  const id = uuid(problems, at(path, 'id'), value.id);
  return id === null ? null : { kind, id };
}

/** Checks a whole document; every problem is pushed with its path. Null when there is any. */
export function parseSearchSettings(
  problems: Problems,
  path: string,
  value: unknown,
): SearchSettings | null {
  const before = problems.length;
  if (!closedObject(problems, path, value, ['popular'])) return null;
  const popular = list(
    problems,
    at(path, 'popular'),
    value.popular,
    0,
    SEARCH_SETTINGS_LIMITS.popular,
    (entryPath, entry) => entryOf(problems, entryPath, entry),
  );
  const seen = new Set<string>();
  popular?.forEach((entry, index) => {
    if (seen.has(keyOf(entry))) problem(problems, at(at(path, 'popular'), index), 'duplicate');
    seen.add(keyOf(entry));
  });
  return popular === null || problems.length > before ? null : { popular };
}

/**
 * A stored document read back. It is checked again, entry by entry: one that no longer passes is
 * left out and the rest is kept, so a damaged row never empties a buyer's page.
 */
export function readStoredSearchSettings(stored: unknown): SearchSettings {
  const entries = isRecord(stored) && Array.isArray(stored.popular) ? stored.popular : [];
  const seen = new Set<string>();
  const popular: PopularSearch[] = [];
  for (const raw of entries as unknown[]) {
    const entry = entryOf([], '', raw);
    if (entry === null || seen.has(keyOf(entry))) continue;
    if (popular.length >= SEARCH_SETTINGS_LIMITS.popular) break;
    seen.add(keyOf(entry));
    popular.push(entry);
  }
  return { popular };
}

export function changedSearchSettings(
  before: SearchSettings,
  after: SearchSettings,
): SearchSettingsSection[] {
  const same =
    before.popular.length === after.popular.length &&
    before.popular.every((entry, index) => {
      const next = after.popular[index]!;
      return entry.kind === 'word'
        ? next.kind === 'word' && next.text === entry.text
        : next.kind === 'category' && next.id === entry.id;
    });
  return same ? [] : ['popular'];
}

/** Every text an admin typed, by path: the blocked-word warning reads them. */
export const searchSettingsTexts = (settings: SearchSettings): Record<string, string> =>
  Object.fromEntries(
    settings.popular.flatMap((entry, index) =>
      entry.kind === 'word' ? [[`popular[${index}].text`, entry.text]] : [],
    ),
  );

/** A popular search as buyers get it: a word to search, or a live category with its address. */
export type PublicPopularSearch =
  | { readonly kind: 'word'; readonly text: string }
  | { readonly kind: 'category'; readonly name: string; readonly href: string };

/**
 * The popular searches buyers see now, in the admin's order. A category that is hidden or empty is
 * left out, by the one rule of every site link; `categories` null (catalog did not answer) leaves
 * out all of them, never the words.
 */
export function publicPopularSearches(
  settings: SearchSettings,
  categories: readonly MenuCategory[] | null,
): PublicPopularSearch[] {
  const rows = categories === null ? null : new Map(categories.map((row) => [row.id, row]));
  const facts = {
    publishedInfoPages: new Set<string>(),
    liveLandingPages: new Set<string>(),
    products: null,
    categories: rows,
  };
  return settings.popular.flatMap((entry): PublicPopularSearch[] => {
    if (entry.kind === 'word') return [entry];
    if (menuLinkStatus({ kind: 'category', id: entry.id }, facts) !== 'live') return [];
    const { name, slug } = rows!.get(entry.id)!;
    return [{ kind: 'category', name, href: `/c/${slug}` }];
  });
}
