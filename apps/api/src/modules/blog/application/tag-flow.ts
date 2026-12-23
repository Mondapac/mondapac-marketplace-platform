import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { blockedFields } from '../../../platform/content-filter/content-filter';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
} from '../../../platform/list-export';
import {
  BlogTagDeleted,
  BlogTagHidden,
  BlogTagMerged,
  BlogTagSaved,
  BlogTagUnmerged,
} from '../domain/audit';
import { closedObject, isUuid, problem, uuid } from '../domain/fields';
import type { Problems } from '../domain/fields';
import {
  countTags,
  isExactly,
  matchesQuery,
  mergeResult,
  mergeSets,
  NO_TAG_COUNTS,
  parseTagChange,
  stemsLookSimilar,
  stemsOf,
  tagStem,
  startsWithQuery,
  textsAfter,
  type TagChange,
  type TagCounts,
  type TagUse,
  type TagWords,
} from '../domain/tags';
import { MAX_TAGS } from '../domain/taxonomy';
import type { BlogDependencies } from './blog-dependencies';
import { invalid } from './failures';
import type { BlogFailure } from './failures';
import { adminOf, fieldsOf, policyOf } from './post-support';
import type { BlogMarketPolicy } from './ports/blog-policy';
import type { Stamp, TagId, TagRecord } from './ports/blog.repository';

// The tags of a Market (blog upgrade PR 1.2): the Tags super list (search, chips, sort, pages,
// export), the editor's picker (server search, exact match, similar names, inline create by any
// writer, john Q2), rename with names per language and an optional new address (the old one stays a
// redirect), the Hidden switch, merge into a successor (one step, undoable; versions never
// rewritten) and delete of a tag no version ever named. Counts are of distinct posts, over the live
// and open version of each post, and work on the merge set (a tag and the tags merged into it).
// At most 2,000 tags a Market, so a read takes them all and filters, sorts and pages in memory.

/** The most tags one merge, hide or delete names. */
export const TAG_BATCH_MAX = 200;
/** The most tags merged into one target at once (as for categories). */
export const TAG_MERGE_MAX = 50;
export const TAG_LIST_DEFAULT_PAGE_SIZE = 25;
export const TAG_LIST_MAX_PAGE_SIZE = 100;
/** The search text at most (characters). */
export const TAG_SEARCH_MAX = 100;
/** The picker's matches at most, and its similar names. */
export const PICK_LIMIT = 8;
export const PICK_SIMILAR_LIMIT = 3;
export const SIMILAR_LIMIT = 5;

export const TAG_FILTERS = [
  'unused',
  'deletable',
  'missing-translation',
  'merged',
  'hidden',
] as const;
export type TagFilter = (typeof TAG_FILTERS)[number];
export const TAG_SORT_KEYS = ['name', 'posts', 'last-used'] as const;
export type TagSortKey = (typeof TAG_SORT_KEYS)[number];
/** The filter panel of the Tags list (blog upgrade PR 2.2): on the site or hidden, used or not. */
export const TAG_VISIBILITY_FILTERS = ['shown', 'hidden'] as const;
export const TAG_USE_FILTERS = ['on-posts', 'not-on-posts'] as const;
/** The keys of the Tags list's query that choose rows (a saved filter holds them). */
export const TAG_SELECTOR_KEYS = ['q', 'filter', 'visibility', 'use', 'missing'] as const;
const LOCALE_CODE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/u;

const instant = (value: Temporal.Instant | null): string | null =>
  value === null ? null : value.toString();

// ------------------------------------------------------------------------------ views

/** A tag as the Tags list and its side panel read it. */
export interface AdminTagView {
  readonly id: string;
  readonly slug: string;
  /** The name in the Market's default language. */
  readonly name: string;
  /** Every language's name, the default one included. */
  readonly names: Readonly<Record<string, string>>;
  /** The languages that have a description. */
  readonly descriptions: Readonly<Record<string, string>>;
  readonly hidden: boolean;
  readonly state: 'active' | 'merged';
  readonly mergedIntoId: string | null;
  /** The default-language name of the tag it was merged into ("Merged into Lamb"). */
  readonly mergedIntoName: string | null;
  readonly mergedAt: string | null;
  /** Distinct posts over the merge set: on the site now, and all (live or open, not archived). */
  readonly counts: { readonly live: number; readonly all: number };
  readonly lastUsedAt: string | null;
  /** In no live and no open version of any post ("Not on any post"). */
  readonly notOnAnyPost: boolean;
  /** No version (retired ones included) names it and none is merged into it: Delete is offered. */
  readonly deletable: boolean;
  /** The Market's languages it has no name in. */
  readonly missingLocales: readonly string[];
}

/** A tag in the editor's picker and in a similar-names answer. */
export interface TagPick {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly hidden: boolean;
  readonly mergedIntoId: string | null;
  /** Distinct posts (live or open) over the merge set. */
  readonly posts: number;
}

/** What the tag rules read once per call: every tag with its merge set, counts and use. */
interface TagFacts {
  readonly tags: readonly TagRecord[];
  readonly byId: ReadonlyMap<string, TagRecord>;
  readonly sets: ReadonlyMap<string, ReadonlySet<string>>;
  readonly counts: ReadonlyMap<string, TagCounts>;
  readonly inUse: ReadonlySet<string>;
  readonly uses: readonly TagUse[];
  /** The stems of each tag's names and slug, taken once per read (similar names). */
  readonly stems: ReadonlyMap<string, readonly string[]>;
}

/** The tags of the Market without any count: what the picker matches against. */
function tagFacts(tags: readonly TagRecord[]): TagFacts {
  return {
    tags,
    byId: new Map(tags.map((tag) => [tag.id, tag])),
    sets: mergeSets(tags),
    counts: new Map(),
    inUse: new Set(),
    uses: [],
    stems: new Map(tags.map((tag) => [tag.id, stemsOf(wordsOf(tag))])),
  };
}

/** Every tag with its counts over every post: the Tags list, its export and the writes. */
async function readFacts(deps: BlogDependencies, market: MarketContext): Promise<TagFacts> {
  const base = tagFacts(await deps.posts.listTags(market));
  const uses = await deps.posts.tagUses(market);
  const inUse = await deps.posts.tagsInUse(market);
  return { ...base, counts: countTags(base.sets, uses), inUse, uses };
}

/**
 * The counts of only the given tags (over their merge sets), read from the posts that hold one of
 * them: the picker and the similar names need a few, never every post of the Market.
 */
async function withCountsOf(
  deps: BlogDependencies,
  market: MarketContext,
  base: TagFacts,
  tags: readonly TagRecord[],
): Promise<TagFacts> {
  const sets = new Map<string, ReadonlySet<string>>();
  for (const tag of tags) sets.set(tag.id, base.sets.get(tag.id) ?? new Set([tag.id]));
  const members = [...new Set([...sets.values()].flatMap((set) => [...set]))] as TagId[];
  if (members.length === 0) return base;
  const uses = await deps.posts.tagUses(market, members);
  return { ...base, counts: countTags(sets, uses) };
}

const wordsOf = (tag: TagRecord): TagWords => ({
  names: [tag.name, ...[...tag.translations.values()].map((text) => text.name)],
  slug: tag.slug,
});

function namesOf(tag: TagRecord, defaultLocale: string): Record<string, string> {
  const names: Record<string, string> = { [defaultLocale]: tag.name };
  for (const [locale, text] of tag.translations) {
    if (locale !== defaultLocale) names[locale] = text.name;
  }
  return names;
}

function descriptionsOf(tag: TagRecord, defaultLocale: string): Record<string, string> {
  const descriptions: Record<string, string> = {};
  if (tag.description !== null) descriptions[defaultLocale] = tag.description;
  for (const [locale, text] of tag.translations) {
    if (locale !== defaultLocale && text.description !== null)
      descriptions[locale] = text.description;
  }
  return descriptions;
}

function viewOf(tag: TagRecord, facts: TagFacts, policy: BlogMarketPolicy): AdminTagView {
  const counts = facts.counts.get(tag.id) ?? NO_TAG_COUNTS;
  const names = namesOf(tag, policy.defaultLocale);
  return {
    id: tag.id,
    slug: tag.slug,
    name: tag.name,
    names,
    descriptions: descriptionsOf(tag, policy.defaultLocale),
    hidden: tag.hidden,
    state: tag.mergedIntoId === null ? 'active' : 'merged',
    mergedIntoId: tag.mergedIntoId,
    mergedIntoName:
      tag.mergedIntoId === null ? null : (facts.byId.get(tag.mergedIntoId)?.name ?? null),
    mergedAt: instant(tag.mergedAt),
    counts: { live: counts.live, all: counts.all },
    lastUsedAt: instant(counts.lastUsedAt),
    notOnAnyPost: counts.all === 0,
    deletable: !facts.inUse.has(tag.id) && !facts.tags.some((t) => t.mergedIntoId === tag.id),
    missingLocales: policy.supportedLocales.filter((locale) => !(locale in names)),
  };
}

const pickOf = (tag: TagRecord, facts: TagFacts): TagPick => ({
  id: tag.id,
  slug: tag.slug,
  name: tag.name,
  hidden: tag.hidden,
  mergedIntoId: tag.mergedIntoId,
  posts: (facts.counts.get(tag.id) ?? NO_TAG_COUNTS).all,
});

/** The view of one tag, read again inside the caller's unit. */
async function freshView(
  deps: BlogDependencies,
  market: MarketContext,
  policy: BlogMarketPolicy,
  id: string,
): Promise<AdminTagView> {
  const facts = await readFacts(deps, market);
  return viewOf(facts.byId.get(id)!, facts, policy);
}

/** Most posts first, then the name, then the id: the order similar names are offered in. */
const byPostsThenName = (facts: TagFacts) => (a: TagRecord, b: TagRecord) =>
  (facts.counts.get(b.id)?.all ?? 0) - (facts.counts.get(a.id)?.all ?? 0) || compareNames(a, b);

const compareNames = (a: TagRecord, b: TagRecord): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1);

/**
 * Active tags (not merged) that look like `text` by a name or the slug, most used first, without
 * the tags in `except`. A merged tag that looks like it is offered as its successor.
 */
function similarOf(
  facts: TagFacts,
  text: string,
  except: ReadonlySet<string>,
  limit: number,
): TagRecord[] {
  return similarCandidates(facts, text, except).sort(byPostsThenName(facts)).slice(0, limit);
}

/** What `similarOf` chooses from, unordered: hidden tags are never offered. */
function similarCandidates(
  facts: TagFacts,
  text: string,
  except: ReadonlySet<string>,
): TagRecord[] {
  const mine = tagStem(text);
  const found = new Map<string, TagRecord>();
  for (const tag of facts.tags) {
    const stems = facts.stems.get(tag.id) ?? [];
    if (!stems.some((theirs) => stemsLookSimilar(mine, theirs))) continue;
    const offered = tag.mergedIntoId === null ? tag : facts.byId.get(tag.mergedIntoId);
    if (offered === undefined || offered.hidden || except.has(offered.id)) continue;
    found.set(offered.id, offered);
  }
  return [...found.values()];
}

// ------------------------------------------------------------------------------ queries

type Query = Readonly<Record<string, unknown>>;

/** Refuses a key outside `allowed` and a value that is not one string (no value is echoed). */
function closedQuery(q: unknown, allowed: readonly string[], problems: Problems): q is Query {
  if (typeof q !== 'object' || q === null || Array.isArray(q)) {
    problem(problems, 'query', 'type');
    return false;
  }
  const unknown = Object.keys(q)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10);
  for (const key of unknown) {
    problem(
      problems,
      Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      'unknown-field',
    );
  }
  for (const [key, value] of Object.entries(q)) {
    if (allowed.includes(key) && typeof value !== 'string') problem(problems, key, 'type');
  }
  return problems.length === 0;
}

/** A search text: trimmed, at most 100 characters, no control character; null when empty. */
function searchOf(problems: Problems, path: string, value: unknown): string | null {
  if (value === undefined || value === '') return null;
  const text = typeof value === 'string' ? value.trim() : null;
  if (text === null || /[\p{Cc}\p{Co}\p{Cs}\p{Cn}]/u.test(text)) problem(problems, path, 'format');
  else if (Array.from(text).length > TAG_SEARCH_MAX) problem(problems, path, 'length');
  else if (text !== '') return text;
  return null;
}

const whole = (value: unknown, min: number, max: number): number | null => {
  if (typeof value !== 'string' || !/^[0-9]{1,6}$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
};

/** A comma-separated list of tag ids, at most `max`, no repeat. */
function idsOf(problems: Problems, path: string, value: unknown, max: number): TagId[] {
  if (value === undefined || value === '') return [];
  if (typeof value !== 'string') {
    problem(problems, path, 'format');
    return [];
  }
  const parts = value.split(',').map((part) => part.trim().toLowerCase());
  if (parts.length > max) {
    problem(problems, path, 'length');
    return [];
  }
  const ids: TagId[] = [];
  for (const part of parts) {
    if (!isUuid(part)) {
      problem(problems, path, 'format');
      return [];
    }
    if (!ids.includes(part as TagId)) ids.push(part as TagId);
  }
  return ids;
}

/** The selector of the Tags list (and its export): search, chips, sort. */
interface TagSelector {
  readonly search: string | null;
  readonly filters: readonly TagFilter[];
  /** The filter panel: shown on the site or hidden; on a post or not; no name in a language. */
  readonly visibility: (typeof TAG_VISIBILITY_FILTERS)[number] | null;
  readonly use: (typeof TAG_USE_FILTERS)[number] | null;
  readonly missing: string | null;
  readonly sort: TagSortKey;
  readonly direction: 'asc' | 'desc';
}

function parseSelector(q: Query, problems: Problems): TagSelector {
  const search = searchOf(problems, 'q', q.q);
  const filters: TagFilter[] = [];
  if (q.filter !== undefined && q.filter !== '') {
    const chips = typeof q.filter === 'string' ? q.filter.split(',') : [''];
    for (const part of chips) {
      const chip = part.trim() as TagFilter;
      if (!TAG_FILTERS.includes(chip)) problem(problems, 'filter', 'value');
      else if (!filters.includes(chip)) filters.push(chip);
    }
  }
  const oneOf = <T extends string>(key: string, allowed: readonly T[]): T | null => {
    const value = q[key];
    if (value === undefined || value === '') return null;
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
      return value as T;
    }
    problem(problems, key, 'value');
    return null;
  };
  const visibility = oneOf('visibility', TAG_VISIBILITY_FILTERS);
  const use = oneOf('use', TAG_USE_FILTERS);
  let missing: string | null = null;
  if (q.missing !== undefined && q.missing !== '') {
    if (typeof q.missing === 'string' && LOCALE_CODE.test(q.missing)) missing = q.missing;
    else problem(problems, 'missing', 'value');
  }
  let sort: TagSortKey = 'name';
  if (q.sort !== undefined) {
    if (TAG_SORT_KEYS.includes(q.sort as TagSortKey)) sort = q.sort as TagSortKey;
    else problem(problems, 'sort', 'value');
  }
  let direction: 'asc' | 'desc' = sort === 'name' ? 'asc' : 'desc';
  if (q.direction !== undefined) {
    if (q.direction === 'asc' || q.direction === 'desc') direction = q.direction;
    else problem(problems, 'direction', 'value');
  }
  return { search, filters, visibility, use, missing, sort, direction };
}

/**
 * The Tags list's own reading of the keys that choose rows, for its saved filters: the fields it
 * refuses, and the canonical text of each key it accepted.
 */
export function readTagSelector(query: Readonly<Record<string, string>>): {
  readonly fields: readonly { readonly path: string; readonly code: string }[];
  readonly canonical: Readonly<Record<string, string>>;
} {
  const problems: Problems = [];
  const selector = parseSelector(query, problems);
  const canonical: Record<string, string> = {};
  if (selector.search !== null) canonical['q'] = selector.search;
  if (selector.filters.length > 0) {
    canonical['filter'] = TAG_FILTERS.filter((chip) => selector.filters.includes(chip)).join(',');
  }
  if (selector.visibility !== null) canonical['visibility'] = selector.visibility;
  if (selector.use !== null) canonical['use'] = selector.use;
  if (selector.missing !== null) canonical['missing'] = selector.missing;
  return { fields: problems, canonical };
}

/** Whether a tag passes the search and the filter panel (not the chips). */
function passesPanel(view: AdminTagView, selector: TagSelector): boolean {
  if (selector.visibility !== null && view.hidden !== (selector.visibility === 'hidden')) {
    return false;
  }
  if (selector.use !== null && view.notOnAnyPost !== (selector.use === 'not-on-posts')) {
    return false;
  }
  return selector.missing === null || view.missingLocales.includes(selector.missing);
}

/** Whether a tag passes one chip. */
function passes(chip: TagFilter, view: AdminTagView): boolean {
  switch (chip) {
    case 'unused':
      return view.notOnAnyPost;
    case 'deletable':
      return view.deletable;
    case 'missing-translation':
      return view.missingLocales.length > 0;
    case 'merged':
      return view.state === 'merged';
    case 'hidden':
      return view.hidden;
  }
}

/**
 * The tags a selector picks, in its order. Merged tags show only with the Merged chip; every chip
 * narrows (they combine with AND). Ties: the name, then the id.
 */
function select(facts: TagFacts, policy: BlogMarketPolicy, selector: TagSelector): AdminTagView[] {
  const views = facts.tags
    .filter((tag) => selector.search === null || matchesQuery(wordsOf(tag), selector.search))
    .map((tag) => viewOf(tag, facts, policy))
    .filter(
      (view) =>
        passesPanel(view, selector) &&
        (view.state === 'active' || selector.filters.includes('merged')) &&
        selector.filters.every((chip) => passes(chip, view)),
    );
  const sign = selector.direction === 'asc' ? 1 : -1;
  const byName = (a: AdminTagView, b: AdminTagView) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1);
  return views.sort((a, b) => {
    if (selector.sort === 'posts') return sign * (a.counts.all - b.counts.all) || byName(a, b);
    if (selector.sort === 'last-used') {
      // Never used: always last.
      if (a.lastUsedAt === null || b.lastUsedAt === null) {
        return (a.lastUsedAt === null ? 1 : 0) - (b.lastUsedAt === null ? 1 : 0) || byName(a, b);
      }
      return (
        sign * (a.lastUsedAt < b.lastUsedAt ? -1 : a.lastUsedAt > b.lastUsedAt ? 1 : 0) ||
        byName(a, b)
      );
    }
    return sign * byName(a, b);
  });
}

/**
 * The count of each chip, over the Market's tags that the search and the filter panel keep (the
 * Merged chip over merged ones, the rest over active ones), and `all`: the active ones.
 */
function chipCounts(
  facts: TagFacts,
  policy: BlogMarketPolicy,
  selector: TagSelector,
): Record<TagFilter | 'all', number> {
  const counts: Record<TagFilter | 'all', number> = {
    all: 0,
    unused: 0,
    deletable: 0,
    'missing-translation': 0,
    merged: 0,
    hidden: 0,
  };
  for (const tag of facts.tags) {
    if (selector.search !== null && !matchesQuery(wordsOf(tag), selector.search)) continue;
    const view = viewOf(tag, facts, policy);
    if (!passesPanel(view, selector)) continue;
    if (view.state === 'merged') {
      counts.merged += 1;
      continue;
    }
    counts.all += 1;
    for (const chip of TAG_FILTERS) if (chip !== 'merged' && passes(chip, view)) counts[chip] += 1;
  }
  return counts;
}

export interface AdminTagPage {
  readonly items: readonly (AdminTagView & {
    /** An active tag with more posts that looks like this one ("Similar to Lamb"). */
    readonly similarTo: { readonly id: string; readonly name: string } | null;
  })[];
  /** Per chip, and `all` (active tags), over what the search and the filter panel keep. */
  readonly chips: Readonly<Record<TagFilter | 'all', number>>;
  /** Tags matching over all pages; null when the Market lists with Previous and next. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  /** How the rows are paged (the panel's `paging`, page numbers by default). */
  readonly paging: 'pages' | 'prev-next';
  readonly hasMore: boolean;
  /** Same as `hasMore`, under the name of the list query contract the panel's list reads. */
  readonly hasNext: boolean;
  /** The Market's languages (default first), for the names of a tag. */
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
}

const LIST_KEYS = [...TAG_SELECTOR_KEYS, 'sort', 'direction', 'page', 'pageSize', 'paging'];

/** The Tags super list: one page of what the selector picks, with its total and the chip counts. */
export async function listTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<AdminTagPage, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, LIST_KEYS, problems)) return err(fieldsOf(problems));
  const selector = parseSelector(q, problems);
  let page = 1;
  if (q.page !== undefined) {
    const given = whole(q.page, 1, 100_000);
    if (given === null) problem(problems, 'page', 'range');
    else page = given;
  }
  let pageSize = TAG_LIST_DEFAULT_PAGE_SIZE;
  if (q.pageSize !== undefined) {
    const given = whole(q.pageSize, 1, TAG_LIST_MAX_PAGE_SIZE);
    if (given === null) problem(problems, 'pageSize', 'range');
    else pageSize = given;
  }
  let paging: 'pages' | 'prev-next' = 'pages';
  if (q.paging !== undefined) {
    if (q.paging === 'pages' || q.paging === 'prev-next') paging = q.paging;
    else problem(problems, 'paging', 'value');
  }
  if (problems.length > 0) return err(fieldsOf(problems));
  return deps.unitOfWork.run<AdminTagPage, BlogFailure>(
    market,
    async () => {
      const facts = await readFacts(deps, market);
      const picked = select(facts, policy, selector);
      const rows = picked.slice((page - 1) * pageSize, page * pageSize);
      return ok({
        items: rows.map((view) => {
          const tag = facts.byId.get(view.id)!;
          const mine = facts.counts.get(view.id)?.all ?? 0;
          const bigger =
            view.state === 'merged'
              ? undefined
              : similarOf(facts, tag.name, new Set([view.id]), SIMILAR_LIMIT).find((other) => {
                  const theirs = facts.counts.get(other.id)?.all ?? 0;
                  return theirs > mine || (theirs === mine && compareNames(other, tag) < 0);
                });
          return {
            ...view,
            similarTo: bigger === undefined ? null : { id: bigger.id, name: bigger.name },
          };
        }),
        chips: chipCounts(facts, policy, selector),
        total: paging === 'pages' ? picked.length : null,
        page,
        pageSize,
        paging,
        hasMore: page * pageSize < picked.length,
        hasNext: page * pageSize < picked.length,
        locales: { default: policy.defaultLocale, supported: [...policy.supportedLocales] },
      });
    },
    { readOnly: true },
  );
}

/** One tag with its view (the side panel). */
export async function viewTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly tag: unknown },
): Promise<Result<AdminTagView, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (!isUuid(input?.tag)) return err({ code: 'blog.tag-not-found' });
  const id = input.tag;
  return deps.unitOfWork.run<AdminTagView, BlogFailure>(
    market,
    async () => {
      const facts = await readFacts(deps, market);
      const tag = facts.byId.get(id);
      return tag === undefined
        ? err({ code: 'blog.tag-not-found' })
        : ok(viewOf(tag, facts, policy));
    },
    { readOnly: true },
  );
}

const EXPORT_KEYS = ['format', 'ids', ...TAG_SELECTOR_KEYS, 'sort', 'direction'];
const EXPORT_HEADERS = [
  'Tag ID',
  'Name',
  'Slug',
  'Posts on site',
  'Posts',
  'Languages',
  'Missing languages',
  'Hidden',
  'Merged into (ID)',
  'Can be deleted',
  'Last used (UTC)',
];

/**
 * The Tags list as a CSV or XLSX file: the chosen `ids` (at most 200; an id that is not a tag of
 * the Market refuses the whole file as not found) or what the selector picks, in its order. Names
 * are written as text (the CSV writer guards formulas). No description is written.
 */
export async function exportTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<ExportFile, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, EXPORT_KEYS, problems)) return err(fieldsOf(problems));
  const format = parseExportFormat(q.format);
  if (!format.ok) return format;
  const selector = parseSelector(q, problems);
  let wanted: readonly string[] | null = null;
  if (q.ids !== undefined && q.ids !== '') {
    const listed = parseExportIds(q.ids as string, TAG_BATCH_MAX, (part) => {
      const id = part.trim().toLowerCase();
      return isUuid(id) ? id : null;
    });
    if (!listed.ok) return listed;
    wanted = listed.value;
  }
  if (problems.length > 0) return err(fieldsOf(problems));
  const read = await deps.unitOfWork.run<AdminTagView[], BlogFailure>(
    market,
    async () => {
      const facts = await readFacts(deps, market);
      if (wanted === null) return ok(select(facts, policy, selector));
      if (wanted.some((id) => !facts.byId.has(id))) return err({ code: 'blog.tag-not-found' });
      return ok(wanted.map((id) => viewOf(facts.byId.get(id)!, facts, policy)));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const size = checkExportSize(
    Math.min(read.value.length, LIST_EXPORT_MAX_ROWS + 1),
    read.value.length,
  );
  if (!size.ok) return size;
  const rows = read.value;
  async function* groups(): AsyncGenerator<readonly (readonly ExportCell[])[]> {
    // The rows were read in one unit above; the file is written from them.
    await Promise.resolve();
    yield [EXPORT_HEADERS];
    yield rows.map((view) => [
      view.id,
      view.name,
      view.slug,
      view.counts.live,
      view.counts.all,
      Object.keys(view.names).join(' '),
      view.missingLocales.join(' '),
      view.hidden ? 'Yes' : 'No',
      view.mergedIntoId ?? '',
      view.deletable ? 'Yes' : 'No',
      view.lastUsedAt ?? '',
    ]);
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'blog-tags',
      sheetName: 'Blog tags',
      day: deps.clock.now().toString().slice(0, 10),
      groups: groups(),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

export interface TagPickAnswer {
  /** Active, shown tags not in `ids` that hold every word typed; those that start with it first. */
  readonly matches: readonly TagPick[];
  /** The tag named exactly what was typed (a merged one answers its successor); null: none. */
  readonly exact: TagPick | null;
  /** When the name typed is a merged tag's: that tag's name ("Lamb, merged from Lambs"). */
  readonly exactMergedFrom: string | null;
  /** When nothing is named exactly that: tags that look like it ("Use Lamb instead"). */
  readonly similar: readonly TagPick[];
  /** The tags of `ids`, as they are (a merged or hidden one says so), for the picked chips. */
  readonly picked: readonly TagPick[];
}

/**
 * The post editor's tag picker: server search over every name (all languages) and the slug. `ids`
 * (at most 10, the post's tags) are left out of the matches and answered as `picked`.
 */
export async function pickTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<TagPickAnswer, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, ['q', 'ids'], problems)) return err(fieldsOf(problems));
  const text = searchOf(problems, 'q', q.q);
  const ids = idsOf(problems, 'ids', q.ids, 10);
  if (problems.length > 0) return err(fieldsOf(problems));
  return deps.unitOfWork.run<TagPickAnswer, BlogFailure>(
    market,
    async () => {
      const base = tagFacts(await deps.posts.listTags(market));
      const onPost = new Set<string>(ids);
      const open = base.tags.filter(
        (tag) => tag.mergedIntoId === null && !tag.hidden && !onPost.has(tag.id),
      );
      const query = text ?? '';
      const matches = open
        .filter((tag) => matchesQuery(wordsOf(tag), query))
        .sort(
          (a, b) =>
            Number(startsWithQuery(wordsOf(b), query)) -
              Number(startsWithQuery(wordsOf(a), query)) || compareNames(a, b),
        )
        .slice(0, PICK_LIMIT);
      let exact: TagRecord | null = null;
      let exactMergedFrom: string | null = null;
      if (text !== null) {
        const named = base.tags.find((tag) => isExactly(wordsOf(tag), text)) ?? null;
        if (named !== null && named.mergedIntoId !== null) {
          exact = base.byId.get(named.mergedIntoId) ?? null;
          exactMergedFrom = exact === null ? null : named.name;
        } else exact = named;
      }
      const candidates =
        text === null || exact !== null ? [] : similarCandidates(base, text, new Set());
      const picked = ids.flatMap((id) => {
        const tag = base.byId.get(id);
        return tag === undefined ? [] : [tag];
      });
      // Counts only for the tags of the answer (at most 21, plus the similar candidates).
      const facts = await withCountsOf(deps, market, base, [
        ...matches,
        ...(exact === null ? [] : [exact]),
        ...candidates,
        ...picked,
      ]);
      const similar = candidates.sort(byPostsThenName(facts)).slice(0, PICK_SIMILAR_LIMIT);
      return ok({
        matches: matches.map((tag) => pickOf(tag, facts)),
        exact: exact === null ? null : pickOf(exact, facts),
        exactMergedFrom,
        similar: similar.map((tag) => pickOf(tag, facts)),
        picked: picked.map((tag) => pickOf(tag, facts)),
      });
    },
    { readOnly: true },
  );
}

/**
 * Tags that look like a name about to be made or given (the duplicate warning of the Tags page):
 * active ones, most used first, at most five, without the tag `except` (a rename).
 */
export async function similarTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<{ readonly tags: readonly TagPick[] }, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, ['name', 'except'], problems)) return err(fieldsOf(problems));
  const name = searchOf(problems, 'name', q.name);
  if (name === null && problems.length === 0) problem(problems, 'name', 'required');
  const except = idsOf(problems, 'except', q.except, 1);
  if (problems.length > 0 || name === null) return err(fieldsOf(problems));
  return deps.unitOfWork.run<{ readonly tags: readonly TagPick[] }, BlogFailure>(
    market,
    async () => {
      const base = tagFacts(await deps.posts.listTags(market));
      const candidates = similarCandidates(base, name, new Set(except));
      const facts = await withCountsOf(deps, market, base, candidates);
      const tags = candidates.sort(byPostsThenName(facts)).slice(0, SIMILAR_LIMIT);
      return ok({ tags: tags.map((tag) => pickOf(tag, facts)) });
    },
    { readOnly: true },
  );
}

// ------------------------------------------------------------------------------ changes

/** Blocked words in a name or a description, as field problems. */
function blockedProblems(change: TagChange, terms: readonly string[]): Problems {
  const fields: Record<string, string | null> = {};
  for (const [locale, name] of change.names ?? []) fields[`names.${locale}`] = name;
  for (const [locale, text] of change.descriptions ?? []) fields[`descriptions.${locale}`] = text;
  return blockedFields(fields, terms).map((path) => ({ path, code: 'blocked-term' }));
}

/**
 * Whether `slug` is free for tag `id` (null: a new one): no other tag has it now, and it is no
 * other tag's old slug. Its own old slug is free (the redirect is removed).
 */
async function slugFree(
  deps: BlogDependencies,
  market: MarketContext,
  slug: string,
  id: TagId | null,
): Promise<boolean> {
  const holder = await deps.posts.findTagBySlug(market, slug);
  if (holder !== null && holder.id !== id) return false;
  const redirect = await deps.posts.findTagRedirect(market, slug);
  return redirect === null || redirect === id;
}

/** The checks of a new tag's body, before the unit: the change, or the refusal. */
function newTagChange(
  deps: BlogDependencies,
  context: CallContext,
  body: unknown,
): Result<{ readonly change: TagChange; readonly policy: BlogMarketPolicy }, BlogFailure> {
  const policy = policyOf(deps, context.market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const parsed = parseTagChange(body, policy, 'create');
  if (parsed.change === null) return err(fieldsOf(parsed.problems));
  const blocked = blockedProblems(parsed.change, policy.blockedTerms);
  if (blocked.length > 0) {
    const single = typeof body === 'object' && body !== null && 'name' in body;
    return err(
      fieldsOf(
        blocked.map((p) => (single && p.path.startsWith('names.') ? { ...p, path: 'name' } : p)),
      ),
    );
  }
  return ok({ change: parsed.change, policy });
}

/** Makes a tag inside the caller's unit; the refusal when its address is taken or the Market is full. */
async function insertNewTag(
  deps: BlogDependencies,
  context: CallContext,
  stamp: Stamp,
  change: TagChange,
  policy: BlogMarketPolicy,
  source: 'tags-page' | 'editor',
): Promise<Result<TagRecord, BlogFailure>> {
  const { market } = context;
  const slug = change.slug!;
  if (!(await slugFree(deps, market, slug, null))) return err({ code: 'blog.tag-slug-taken' });
  if ((await deps.posts.listTags(market)).length >= MAX_TAGS) return err(invalid('name', 'limit'));
  const texts = textsAfter(
    { name: '', description: null, translations: new Map() },
    change,
    policy.defaultLocale,
  );
  if (texts.strayDescriptions.length > 0) {
    return err(invalid(`descriptions.${texts.strayDescriptions[0]!}`, 'locale'));
  }
  const record: TagRecord = {
    id: deps.ids.next<'BlogTag'>(),
    slug,
    name: texts.name,
    description: texts.description,
    translations: texts.translations,
    hidden: false,
    mergedIntoId: null,
    mergedAt: null,
  };
  await deps.posts.insertTag(market, record, stamp);
  await deps.audit.record(
    context,
    BlogTagSaved.entry(record.id, {
      after: {
        created: true,
        source,
        localeCount: 1 + record.translations.size,
        slugChanged: false,
      },
    }),
  );
  return ok(record);
}

/**
 * Makes a tag from the Tags page (`blog.taxonomy.edit`). Body `{ name }` or `{ names }`, with
 * `slug` and `descriptions` optional. Its address is free: no tag has it and it is no tag's old one.
 */
export async function createTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<AdminTagView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const checked = newTagChange(deps, context, input?.body);
  if (!checked.ok) return checked;
  const { change, policy } = checked.value;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminTagView, BlogFailure>(context.market, async () => {
    await deps.posts.lockTags(context.market);
    const made = await insertNewTag(deps, context, stamp, change, policy, 'tags-page');
    if (!made.ok) return made;
    return ok(await freshView(deps, context.market, policy, made.value.id));
  });
}

/**
 * Makes a tag from the post editor: any writer holding `blog.post.edit` (john, Q2, 23 Dec 2026),
 * after the picker warned about similar names. Body `{ name }` only; audited with source "editor".
 */
export async function createTagInline(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<TagPick, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const problems: Problems = [];
  if (!closedObject(problems, '', input?.body, ['name']) || problems.length > 0) {
    return err(fieldsOf(problems));
  }
  const checked = newTagChange(deps, context, input.body);
  if (!checked.ok) return checked;
  const { change, policy } = checked.value;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<TagPick, BlogFailure>(context.market, async () => {
    await deps.posts.lockTags(context.market);
    const made = await insertNewTag(deps, context, stamp, change, policy, 'editor');
    if (!made.ok) return made;
    return ok({
      id: made.value.id,
      slug: made.value.slug,
      name: made.value.name,
      hidden: false,
      mergedIntoId: null,
      posts: 0,
    });
  });
}

/** Loads a tag for a change, or the refusal; a merged tag is not changed. */
async function activeTag(
  deps: BlogDependencies,
  market: MarketContext,
  raw: unknown,
): Promise<Result<TagRecord, BlogFailure>> {
  if (!isUuid(raw)) return err({ code: 'blog.tag-not-found' });
  const [found] = await deps.posts.findTags(market, [raw as TagId]);
  if (found === undefined) return err({ code: 'blog.tag-not-found' });
  if (found.mergedIntoId !== null) return err({ code: 'blog.tag-not-active' });
  return ok(found);
}

/**
 * Renames a tag: its names in every language (`names`, the whole list), its descriptions, and
 * optionally its address (the old one becomes a redirect; its own old one may be taken back). A
 * merged tag is not edited (`blog.tag-not-active`).
 */
export async function updateTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly tag: unknown; readonly body: unknown },
): Promise<Result<AdminTagView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (!isUuid(input?.tag)) return err({ code: 'blog.tag-not-found' });
  const parsed = parseTagChange(input.body, policy, 'update');
  if (parsed.change === null) return err(fieldsOf(parsed.problems));
  const change = parsed.change;
  const blocked = blockedProblems(change, policy.blockedTerms);
  if (blocked.length > 0) return err(fieldsOf(blocked));
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminTagView, BlogFailure>(market, async () => {
    await deps.posts.lockTags(market);
    const loaded = await activeTag(deps, market, input.tag);
    if (!loaded.ok) return loaded;
    const found = loaded.value;
    const texts = textsAfter(found, change, policy.defaultLocale);
    if (texts.strayDescriptions.length > 0) {
      return err(invalid(`descriptions.${texts.strayDescriptions[0]!}`, 'locale'));
    }
    const slug = change.slug ?? found.slug;
    const slugChanged = slug !== found.slug;
    if (slugChanged && !(await slugFree(deps, market, slug, found.id))) {
      return err({ code: 'blog.tag-slug-taken' });
    }
    if (slugChanged) {
      // Its own old slug taken back is no longer a redirect; the slug it leaves becomes one.
      await deps.posts.removeTagRedirect(market, slug);
    }
    await deps.posts.saveTag(
      market,
      {
        ...found,
        slug,
        name: texts.name,
        description: texts.description,
        translations: texts.translations,
      },
      stamp,
    );
    if (slugChanged) {
      await deps.posts.addTagRedirect(
        market,
        { id: deps.ids.next<'BlogTagRedirect'>(), fromSlug: found.slug, tagId: found.id },
        stamp.at,
      );
    }
    await deps.audit.record(
      context,
      BlogTagSaved.entry(found.id, {
        after: {
          created: false,
          source: 'tags-page',
          localeCount: 1 + texts.translations.size,
          slugChanged,
        },
      }),
    );
    return ok(await freshView(deps, market, policy, found.id));
  });
}

/** Why a tag of a batch was left as it was. */
export interface Skipped {
  readonly id: string;
  readonly reason: 'not-found' | 'merged' | 'in-use';
}

/** The ids of a batch body: 1 to `max` tag ids, no repeat. */
function batchIds(problems: Problems, path: string, value: unknown, max: number): TagId[] {
  const ids: TagId[] = [];
  if (!Array.isArray(value)) problem(problems, path, value === undefined ? 'required' : 'type');
  else if (value.length === 0 || value.length > max) problem(problems, path, 'length');
  else {
    for (const [index, id] of value.entries()) {
      if (!isUuid(id)) problem(problems, `${path}[${index}]`, 'format');
      else if (ids.includes(id as TagId)) problem(problems, `${path}[${index}]`, 'duplicate');
      else ids.push(id as TagId);
    }
  }
  return ids;
}

/**
 * The Hidden switch of one tag or many (the row toggle and the bulk Hide): `{ ids, hidden }`. A
 * merged tag or an id that is no tag of the Market is skipped with its reason; the rest change.
 */
export async function setTagsHidden(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<
  Result<{ readonly changed: readonly string[]; readonly skipped: readonly Skipped[] }, BlogFailure>
> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const body = input?.body;
  if (!closedObject(problems, '', body, ['ids', 'hidden'])) return err(fieldsOf(problems));
  const ids = batchIds(problems, 'ids', body.ids, TAG_BATCH_MAX);
  if (typeof body.hidden !== 'boolean') {
    problem(problems, 'hidden', body.hidden === undefined ? 'required' : 'type');
  }
  if (problems.length > 0) return err(fieldsOf(problems));
  const hidden = body.hidden as boolean;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<
    { readonly changed: readonly string[]; readonly skipped: readonly Skipped[] },
    BlogFailure
  >(market, async () => {
    await deps.posts.lockTags(market);
    const found = new Map<string, TagRecord>(
      (await deps.posts.findTags(market, ids)).map((tag) => [tag.id, tag]),
    );
    const changed: string[] = [];
    const skipped: Skipped[] = [];
    for (const id of ids) {
      const tag = found.get(id);
      if (tag === undefined) skipped.push({ id, reason: 'not-found' });
      else if (tag.mergedIntoId !== null) skipped.push({ id, reason: 'merged' });
      else {
        if (tag.hidden !== hidden) {
          await deps.posts.saveTag(market, { ...tag, hidden }, stamp);
          await deps.audit.record(context, BlogTagHidden.entry(tag.id, { after: { hidden } }));
        }
        changed.push(id);
      }
    }
    return ok({ changed, skipped });
  });
}

/** The target and sources of a merge, or the refusal; read inside the caller's unit. */
function mergeRefusal(
  targetId: TagId,
  sourceIds: readonly TagId[],
  byId: ReadonlyMap<string, TagRecord>,
): BlogFailure | null {
  const target = byId.get(targetId);
  if (target === undefined) return invalid('targetId', 'not-found');
  if (target.mergedIntoId !== null) return { code: 'blog.tag-not-active' };
  for (const [index, id] of sourceIds.entries()) {
    const source = byId.get(id);
    if (id === targetId) return invalid(`sourceIds[${index}]`, 'target');
    if (source === undefined) return invalid(`sourceIds[${index}]`, 'not-found');
    if (source.mergedIntoId !== null) return { code: 'blog.tag-not-active' };
  }
  return null;
}

function mergeBody(
  body: unknown,
): Result<{ readonly targetId: TagId; readonly sourceIds: readonly TagId[] }, BlogFailure> {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, ['targetId', 'sourceIds'])) return err(fieldsOf(problems));
  const targetId = uuid(problems, 'targetId', body.targetId) as TagId | null;
  const sourceIds = batchIds(problems, 'sourceIds', body.sourceIds, TAG_MERGE_MAX);
  if (problems.length > 0 || targetId === null) return err(fieldsOf(problems));
  return ok({ targetId, sourceIds });
}

/** What a merge would give, for the merge dialog: distinct posts and how many had more than one. */
export async function previewTagMerge(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<
  Result<{ readonly live: number; readonly all: number; readonly overlap: number }, BlogFailure>
> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const q = input?.query ?? {};
  if (!closedQuery(q, ['targetId', 'sourceIds'], problems)) return err(fieldsOf(problems));
  const targetId = uuid(problems, 'targetId', q.targetId) as TagId | null;
  const sourceIds = idsOf(problems, 'sourceIds', q.sourceIds, TAG_MERGE_MAX);
  if (sourceIds.length === 0 && problems.length === 0) problem(problems, 'sourceIds', 'required');
  if (problems.length > 0 || targetId === null) return err(fieldsOf(problems));
  return deps.unitOfWork.run<
    { readonly live: number; readonly all: number; readonly overlap: number },
    BlogFailure
  >(
    market,
    async () => {
      const facts = await readFacts(deps, market);
      const refused = mergeRefusal(targetId, sourceIds, facts.byId);
      if (refused !== null) return err(refused);
      return ok(mergeResult(targetId, sourceIds, facts.sets, facts.uses));
    },
    { readOnly: true },
  );
}

/**
 * Merges tags into one target: the sources' posts show under the target, their addresses lead to
 * it, and an open draft moves to it at its next save. Nothing of a version changes. Earlier merges
 * into a source now point at the target (one step). Undone per source with `unmergeTag`.
 */
export async function mergeTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<AdminTagView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const parsed = mergeBody(input?.body);
  if (!parsed.ok) return parsed;
  const { targetId, sourceIds } = parsed.value;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminTagView, BlogFailure>(market, async () => {
    await deps.posts.lockTags(market);
    const tags = await deps.posts.listTags(market);
    const byId = new Map<string, TagRecord>(tags.map((tag) => [tag.id, tag]));
    const refused = mergeRefusal(targetId, sourceIds, byId);
    if (refused !== null) return err(refused);
    for (const sourceId of sourceIds) {
      await deps.posts.repointMergedTags(market, sourceId, targetId, stamp);
      await deps.posts.saveTag(
        market,
        { ...byId.get(sourceId)!, mergedIntoId: targetId, mergedAt: stamp.at },
        stamp,
      );
      await deps.audit.record(
        context,
        BlogTagMerged.entry(sourceId, { after: { mergedIntoId: targetId } }),
      );
    }
    return ok(await freshView(deps, market, policy, targetId));
  });
}

/**
 * Undoes a merge: the pointer is cleared, so the tag's posts and its address are its own again.
 * Open drafts saved meanwhile were moved to the target and stay there; their count is answered
 * (open drafts with the target saved since the merge, which may include drafts that had it already).
 */
export async function unmergeTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly tag: unknown },
): Promise<
  Result<{ readonly tag: AdminTagView; readonly draftsSavedSinceMerge: number }, BlogFailure>
> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (!isUuid(input?.tag)) return err({ code: 'blog.tag-not-found' });
  const id = input.tag as TagId;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<
    { readonly tag: AdminTagView; readonly draftsSavedSinceMerge: number },
    BlogFailure
  >(market, async () => {
    await deps.posts.lockTags(market);
    const [found] = await deps.posts.findTags(market, [id]);
    if (found === undefined) return err({ code: 'blog.tag-not-found' });
    if (found.mergedIntoId === null || found.mergedAt === null) {
      return err({ code: 'blog.wrong-state' });
    }
    const drafts = await deps.posts.countDraftsWithTagSince(
      market,
      found.mergedIntoId,
      found.mergedAt,
    );
    await deps.posts.saveTag(market, { ...found, mergedIntoId: null, mergedAt: null }, stamp);
    await deps.audit.record(
      context,
      BlogTagUnmerged.entry(id, { after: { mergedIntoId: found.mergedIntoId } }),
    );
    return ok({ tag: await freshView(deps, market, policy, id), draftsSavedSinceMerge: drafts });
  });
}

/** Why a tag cannot be deleted now, or null: one a version names, or one others are merged into. */
async function deleteRefusal(
  deps: BlogDependencies,
  market: MarketContext,
  id: TagId,
  tags: readonly TagRecord[],
): Promise<'in-use' | null> {
  if (tags.some((tag) => tag.mergedIntoId === id)) return 'in-use';
  return (await deps.posts.tagInUse(market, id)) ? 'in-use' : null;
}

/**
 * Deletes a tag no version (retired ones included) names and nothing is merged into ("Can be
 * deleted"); for any other the panel offers Hide or Merge. Its old addresses go with it.
 */
export async function deleteTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly tag: unknown },
): Promise<Result<{ readonly deleted: true }, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  if (!isUuid(input?.tag)) return err({ code: 'blog.tag-not-found' });
  const id = input.tag as TagId;
  return deps.unitOfWork.run<{ readonly deleted: true }, BlogFailure>(market, async () => {
    await deps.posts.lockTags(market);
    const tags = await deps.posts.listTags(market);
    if (!tags.some((tag) => tag.id === id)) return err({ code: 'blog.tag-not-found' });
    if ((await deleteRefusal(deps, market, id, tags)) !== null)
      return err({ code: 'blog.tag-in-use' });
    await deps.posts.deleteTag(market, id);
    await deps.audit.record(context, BlogTagDeleted.entry(id, { after: { deleted: true } }));
    return ok({ deleted: true });
  });
}

/**
 * The bulk Delete of the Tags list: `{ ids }` (1 to 200). Each tag that can be deleted is; the
 * others are skipped with their reason (the panel's "skipped" report).
 */
export async function deleteTags(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<
  Result<{ readonly deleted: readonly string[]; readonly skipped: readonly Skipped[] }, BlogFailure>
> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const body = input?.body;
  if (!closedObject(problems, '', body, ['ids'])) return err(fieldsOf(problems));
  const ids = batchIds(problems, 'ids', body.ids, TAG_BATCH_MAX);
  if (problems.length > 0) return err(fieldsOf(problems));
  return deps.unitOfWork.run<
    { readonly deleted: readonly string[]; readonly skipped: readonly Skipped[] },
    BlogFailure
  >(market, async () => {
    await deps.posts.lockTags(market);
    let tags = await deps.posts.listTags(market);
    const deleted: string[] = [];
    const skipped: Skipped[] = [];
    for (const id of ids) {
      if (!tags.some((tag) => tag.id === id)) {
        skipped.push({ id, reason: 'not-found' });
        continue;
      }
      const refusal = await deleteRefusal(deps, market, id, tags);
      if (refusal !== null) {
        skipped.push({ id, reason: refusal });
        continue;
      }
      await deps.posts.deleteTag(market, id);
      await deps.audit.record(context, BlogTagDeleted.entry(id, { after: { deleted: true } }));
      deleted.push(id);
      tags = tags.filter((tag) => tag.id !== id);
    }
    return ok({ deleted, skipped });
  });
}
