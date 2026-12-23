import { Temporal } from '@mondapac/shared-kernel';
import { at, closedObject, isRecord, plainText, problem } from './fields';
import type { Problems } from './fields';
import { TAG_NAME_MAX } from './taxonomy';

// The rules of tags (blog upgrade PR 1.2): a name in every Market language with a short optional
// description, a slug that may change (the old one stays a redirect), a "hidden" switch, and merge
// into a successor (one step, undoable; versions never rewritten). Counts are of distinct posts and
// work on the merge set: a tag and every tag merged into it. Similar names warn before a new tag is
// made (john, Q2, 23 Dec 2026).

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/u;

export const TAG_SLUG_MAX = 40;
export const TAG_DESCRIPTION_MAX = 300;

/** A tag's name and description in one language. */
export interface TagText {
  readonly name: string;
  readonly description: string | null;
}

/** The slug made from a name: "Café  Spice!" → "cafe-spice"; '' when too short. */
export function slugFromName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, TAG_SLUG_MAX)
    .replace(/-+$/u, '');
  return slug.length < 2 ? '' : slug;
}

/** What an admin sends to make or change a tag. */
export interface TagChange {
  /** Null: made from the default name (create) or as it is (update). */
  readonly slug: string | null;
  /** Every language's name, the default one included; null: as they are (update only). */
  readonly names: ReadonlyMap<string, string> | null;
  /** Language to description (null removes it); null: as they are. */
  readonly descriptions: ReadonlyMap<string, string | null> | null;
}

interface Languages {
  readonly defaultLocale: string;
  readonly supportedLocales: readonly string[];
}

function slugOf(problems: Problems, value: unknown): string | null {
  if (typeof value !== 'string') {
    problem(problems, 'slug', 'type');
    return null;
  }
  const slug = value.trim();
  if (slug.length < 2 || slug.length > TAG_SLUG_MAX) problem(problems, 'slug', 'length');
  else if (!SLUG.test(slug)) problem(problems, 'slug', 'format');
  else return slug;
  return null;
}

/**
 * A tag as the admin sends it. Create: `{ name }` (the editor and the older panel) or `{ names }`,
 * with `slug` and `descriptions` optional. Update: any of `names`, `slug`, `descriptions`. `names`
 * is the whole list: it holds the Market's default language and only supported ones; a language
 * left out loses its name. `descriptions` may name only languages that have a name.
 */
export function parseTagChange(
  input: unknown,
  languages: Languages,
  mode: 'create' | 'update',
): { readonly change: TagChange | null; readonly problems: Problems } {
  const problems: Problems = [];
  const keys =
    mode === 'create'
      ? ['name', 'names', 'slug', 'descriptions']
      : ['names', 'slug', 'descriptions'];
  if (!closedObject(problems, '', input, keys)) return { change: null, problems };
  let names: Map<string, string> | null = null;
  if (mode === 'create' && input.name !== undefined) {
    if (input.names !== undefined) problem(problems, 'name', 'with-names');
    else {
      const name = plainText(problems, 'name', input.name, { max: TAG_NAME_MAX });
      if (name !== null) names = new Map([[languages.defaultLocale, name]]);
    }
  } else if (input.names !== undefined) {
    if (!isRecord(input.names)) problem(problems, 'names', 'type');
    else {
      names = new Map();
      for (const [locale, value] of Object.entries(input.names)) {
        const path = at('names', locale.slice(0, 35));
        if (!LOCALE.test(locale) || !languages.supportedLocales.includes(locale)) {
          problem(problems, path, 'locale');
          continue;
        }
        const name = plainText(problems, path, value, { max: TAG_NAME_MAX });
        if (name !== null) names.set(locale, name);
      }
      if (
        !names.has(languages.defaultLocale) &&
        !problems.some((p) => p.path.startsWith('names'))
      ) {
        problem(problems, at('names', languages.defaultLocale), 'required');
      }
    }
  } else if (mode === 'create') {
    problem(problems, 'names', 'required');
  }
  let descriptions: Map<string, string | null> | null = null;
  if (input.descriptions !== undefined) {
    if (!isRecord(input.descriptions)) problem(problems, 'descriptions', 'type');
    else {
      descriptions = new Map();
      for (const [locale, value] of Object.entries(input.descriptions)) {
        const path = at('descriptions', locale.slice(0, 35));
        if (!LOCALE.test(locale) || !languages.supportedLocales.includes(locale)) {
          problem(problems, path, 'locale');
          continue;
        }
        if (value === null) descriptions.set(locale, null);
        else {
          descriptions.set(
            locale,
            plainText(problems, path, value, { max: TAG_DESCRIPTION_MAX, optional: true }),
          );
        }
      }
    }
  }
  let slug: string | null = null;
  if (input.slug !== undefined) slug = slugOf(problems, input.slug);
  else if (mode === 'create' && names?.has(languages.defaultLocale) === true) {
    const made = slugFromName(names.get(languages.defaultLocale)!);
    if (made === '') problem(problems, 'slug', 'required');
    else slug = made;
  }
  if (
    mode === 'update' &&
    problems.length === 0 &&
    input.names === undefined &&
    input.slug === undefined &&
    input.descriptions === undefined
  ) {
    problem(problems, '', 'empty');
  }
  if (problems.length > 0) return { change: null, problems };
  return { change: { slug, names, descriptions }, problems };
}

/**
 * The texts a tag keeps after a change: the default language's name and description, and every
 * other language that keeps a name (with its description, given or stored). A description given
 * for a language without a name is a problem the caller reports.
 */
export function textsAfter(
  stored: {
    readonly name: string;
    readonly description: string | null;
    readonly translations: ReadonlyMap<string, TagText>;
  },
  change: TagChange,
  defaultLocale: string,
): {
  readonly name: string;
  readonly description: string | null;
  readonly translations: ReadonlyMap<string, TagText>;
  readonly strayDescriptions: readonly string[];
} {
  const storedNames = new Map<string, string>([[defaultLocale, stored.name]]);
  const storedDescriptions = new Map<string, string | null>([[defaultLocale, stored.description]]);
  for (const [locale, text] of stored.translations) {
    if (locale === defaultLocale) continue;
    storedNames.set(locale, text.name);
    storedDescriptions.set(locale, text.description);
  }
  const names = change.names ?? storedNames;
  const description = (locale: string): string | null =>
    change.descriptions?.has(locale) === true
      ? (change.descriptions.get(locale) ?? null)
      : (storedDescriptions.get(locale) ?? null);
  const translations = new Map<string, TagText>();
  for (const [locale, name] of names) {
    if (locale !== defaultLocale)
      translations.set(locale, { name, description: description(locale) });
  }
  return {
    name: names.get(defaultLocale) ?? stored.name,
    description: description(defaultLocale),
    translations,
    strayDescriptions: [...(change.descriptions?.keys() ?? [])].filter((l) => !names.has(l)),
  };
}

// ------------------------------------------------------------------------------ similar names

/** Lower case, accents and marks removed, spaces squeezed: "Café  Spice" → "cafe spice". */
export function normalizeTagText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[\s-]+/gu, ' ')
    .trim();
}

/** Letters and digits only, a final plural "s" dropped: "Lamb recipes" → "lambrecipe". */
export function tagStem(text: string): string {
  const bare = normalizeTagText(text).replace(/[^\p{L}\p{N}]+/gu, '');
  return bare.length > 3 && bare.endsWith('s') ? bare.slice(0, -1) : bare;
}

/**
 * Whether a tag named `theirs` looks like `mine`: the same letters and digits (a plural "s"
 * ignored), or one contained in the other once both are at least three characters ("Lamb" and
 * "lamb recipes"). Each side may be a name or a slug.
 */
export function looksSimilar(mine: string, theirs: string): boolean {
  return stemsLookSimilar(tagStem(mine), tagStem(theirs));
}

/** `looksSimilar` on two stems already taken (`tagStem`), so a list stems each name once. */
export function stemsLookSimilar(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  return a.includes(b) || b.includes(a);
}

/** Every name of a tag (all languages) and its slug, for matching. */
export interface TagWords {
  readonly names: readonly string[];
  readonly slug: string;
}

/** Whether every word of `query` is in one of the tag's names or its slug. Empty query: true. */
export function matchesQuery(tag: TagWords, query: string): boolean {
  const words = normalizeTagText(query).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [...tag.names.map(normalizeTagText), tag.slug.replace(/-/gu, ' ')].join(' | ');
  return words.every((word) => haystack.includes(word));
}

/** Whether a name of the tag (any language) or its slug starts with the query. */
export function startsWithQuery(tag: TagWords, query: string): boolean {
  const q = normalizeTagText(query);
  if (q === '') return false;
  return (
    tag.names.some((name) => normalizeTagText(name).startsWith(q)) ||
    tag.slug.replace(/-/gu, ' ').startsWith(q)
  );
}

/** Whether a name of the tag (any language) is the text, or its slug is the text's slug. */
export function isExactly(tag: TagWords, text: string): boolean {
  const q = normalizeTagText(text);
  if (q === '') return false;
  return tag.names.some((name) => normalizeTagText(name) === q) || tag.slug === slugFromName(text);
}

/** Whether a tag looks like `text` by any of its names or its slug. */
export function similarToText(tag: TagWords, text: string): boolean {
  const mine = tagStem(text);
  return stemsOf(tag).some((theirs) => stemsLookSimilar(mine, theirs));
}

/** The stems of every name of a tag and of its slug (`tagStem`). */
export function stemsOf(tag: TagWords): string[] {
  return [...tag.names, tag.slug].map(tagStem);
}

// ------------------------------------------------------------------------------ counts

/** The tags of the live and the open version of a post that is not archived. */
export interface TagUse {
  readonly postId: string;
  /** The post is on the site (its live version shows). */
  readonly published: boolean;
  readonly live: readonly string[];
  readonly open: readonly string[];
  /** When the live version was published and the open one last saved; null without one. */
  readonly liveAt: Temporal.Instant | null;
  readonly openAt: Temporal.Instant | null;
}

export interface TagCounts {
  /** Distinct posts on the site whose live version has a tag of the set. */
  readonly live: number;
  /** Distinct posts (not archived) whose live or open version has a tag of the set. */
  readonly all: number;
  /** The latest publication or save of a live or open version with a tag of the set; null: never. */
  readonly lastUsedAt: Temporal.Instant | null;
}

export const NO_TAG_COUNTS: TagCounts = { live: 0, all: 0, lastUsedAt: null };

/** The merge set of each tag: an active tag and every tag merged into it; a merged tag alone. */
export function mergeSets(
  tags: readonly { readonly id: string; readonly mergedIntoId: string | null }[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const sets = new Map<string, Set<string>>(tags.map((tag) => [tag.id, new Set([tag.id])]));
  for (const tag of tags) {
    if (tag.mergedIntoId !== null) sets.get(tag.mergedIntoId)?.add(tag.id);
  }
  return sets;
}

const later = (a: Temporal.Instant | null, b: Temporal.Instant | null) =>
  a === null ? b : b === null ? a : Temporal.Instant.compare(a, b) >= 0 ? a : b;

/** The counts of every tag over its merge set, from the uses of the posts. */
export function countTags(
  sets: ReadonlyMap<string, ReadonlySet<string>>,
  uses: readonly TagUse[],
): ReadonlyMap<string, TagCounts> {
  // Which tags each post holds (live, open), once per post.
  const counts = new Map<string, TagCounts>();
  const touched = new Map<
    string,
    { live: Set<string>; all: Set<string>; last: Temporal.Instant | null }
  >();
  const memberOf = new Map<string, string[]>();
  for (const [owner, set] of sets) {
    for (const member of set) memberOf.set(member, [...(memberOf.get(member) ?? []), owner]);
  }
  const entry = (owner: string) => {
    let found = touched.get(owner);
    if (found === undefined) {
      found = { live: new Set(), all: new Set(), last: null };
      touched.set(owner, found);
    }
    return found;
  };
  for (const use of uses) {
    for (const tag of use.live) {
      for (const owner of memberOf.get(tag) ?? []) {
        const e = entry(owner);
        if (use.published) e.live.add(use.postId);
        e.all.add(use.postId);
        e.last = later(e.last, use.liveAt);
      }
    }
    for (const tag of use.open) {
      for (const owner of memberOf.get(tag) ?? []) {
        const e = entry(owner);
        e.all.add(use.postId);
        e.last = later(e.last, use.openAt);
      }
    }
  }
  for (const [owner, e] of touched) {
    counts.set(owner, { live: e.live.size, all: e.all.size, lastUsedAt: e.last });
  }
  return counts;
}

/**
 * What merging `sources` into `target` gives: the distinct posts of the new set, and how many of
 * them already had more than one tag of it (shown once). For the merge dialog.
 */
export function mergeResult(
  target: string,
  sources: readonly string[],
  sets: ReadonlyMap<string, ReadonlySet<string>>,
  uses: readonly TagUse[],
): { readonly live: number; readonly all: number; readonly overlap: number } {
  const members = new Set<string>([...(sets.get(target) ?? [target])]);
  for (const source of sources)
    for (const member of sets.get(source) ?? [source]) members.add(member);
  const groups = [target, ...sources].map((id) => new Set([...(sets.get(id) ?? [id])]));
  const live = new Set<string>();
  const all = new Set<string>();
  let overlap = 0;
  for (const use of uses) {
    const tags = [...use.live, ...use.open];
    if (!tags.some((tag) => members.has(tag))) continue;
    all.add(use.postId);
    if (use.published && use.live.some((tag) => members.has(tag))) live.add(use.postId);
    const groupsHit = groups.filter((group) => tags.some((tag) => group.has(tag))).length;
    if (groupsHit > 1) overlap += 1;
  }
  return { live: live.size, all: all.size, overlap };
}
