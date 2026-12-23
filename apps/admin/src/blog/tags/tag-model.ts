// The words and pure rules of the admin Blog › Tags super list (blog upgrade PR 2.2): the tag as
// the API answers it (docs/modules/blog/notes.md, "Tags"), the list's tabs and filters, the edit
// panel's form, and what a bulk action does to the ticked rows. Names and descriptions are what an
// editor typed: rendered as plain text only.

export const API_TAGS = 'blog/admin/taxonomy/tags';
/** The list's key in the shared saved-filter registry (`lists`). */
export const TAGS_SAVED_KEY = 'admin.blog.tags';

export const TAG_NAME_MAX = 40;
export const TAG_SLUG_MAX = 40;
export const TAG_DESCRIPTION_MAX = 300;
export const TAG_SEARCH_MAX = 100;
/** The most tags one hide, delete or merge names (the API's batch caps). */
export const TAG_BATCH_MAX = 200;
export const TAG_MERGE_MAX = 50;

/** The chips of the API, as the list's tabs after All (the chip each one sets). */
export const TAG_TABS = [
  'all',
  'unused',
  'deletable',
  'missing-translation',
  'hidden',
  'merged',
] as const;
export type TagTab = (typeof TAG_TABS)[number];

export const VISIBILITY_FILTERS = ['shown', 'hidden'] as const;
export const USE_FILTERS = ['on-posts', 'not-on-posts'] as const;

export interface Locales {
  readonly default: string;
  readonly supported: readonly string[];
}

/** A tag as the Tags list and its panel read it. */
export interface AdminTag {
  readonly id: string;
  readonly slug: string;
  /** The name in the Market's default language. */
  readonly name: string;
  /** Every language's name, the default one included. */
  readonly names: Readonly<Record<string, string>>;
  readonly descriptions: Readonly<Record<string, string>>;
  readonly hidden: boolean;
  readonly state: 'active' | 'merged';
  readonly mergedIntoId: string | null;
  /** The name of the tag it was merged into. */
  readonly mergedIntoName: string | null;
  readonly mergedAt: string | null;
  /** Distinct posts over the merge set: on the site now, and all (live or open, not archived). */
  readonly counts: { readonly live: number; readonly all: number };
  readonly lastUsedAt: string | null;
  /** In no live and no open version of any post. */
  readonly notOnAnyPost: boolean;
  /** No version ever named it and none is merged into it: Delete is offered. */
  readonly deletable: boolean;
  readonly missingLocales: readonly string[];
  /** A list row only: an active tag with more posts that looks like this one. */
  readonly similarTo?: { readonly id: string; readonly name: string } | null;
}

/** A tag in a similar-names answer. */
export interface TagPick {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly hidden: boolean;
  readonly mergedIntoId: string | null;
  readonly posts: number;
}

export interface TagListAnswer {
  readonly items: readonly AdminTag[];
  readonly chips: Readonly<Record<string, number>>;
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
  readonly locales: Locales;
}

export interface Skipped {
  readonly id: string;
  readonly reason: 'not-found' | 'merged' | 'in-use';
}

/** The public address of a tag page (noindex on the site). */
export const tagAddress = (slug: string): string => `/blog/tag/${slug}`;

/** The slug made from a name, as the API makes it: "Café  Spice!" → "cafe-spice"; '' when too short. */
export function slugFrom(name: string): string {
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

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
export const slugOk = (slug: string): boolean =>
  slug.length >= 2 && slug.length <= TAG_SLUG_MAX && SLUG.test(slug);

/** What the panel edits: the names and descriptions per language, the address and Hidden. */
export interface TagForm {
  readonly names: Readonly<Record<string, string>>;
  readonly descriptions: Readonly<Record<string, string>>;
  readonly slug: string;
  /** A new tag's address follows its main name until it is typed. */
  readonly slugTouched: boolean;
  readonly hidden: boolean;
}

export const blankForm = (): TagForm => ({
  names: {},
  descriptions: {},
  slug: '',
  slugTouched: false,
  hidden: false,
});

export const formOf = (tag: AdminTag): TagForm => ({
  names: { ...tag.names },
  descriptions: { ...tag.descriptions },
  slug: tag.slug,
  slugTouched: true,
  hidden: tag.hidden,
});

const trimmed = (record: Readonly<Record<string, string>>, locales: readonly string[]) =>
  locales.map((code) => (record[code] ?? '').trim());

export function sameForm(a: TagForm, b: TagForm, locales: readonly string[]): boolean {
  return (
    a.slug.trim() === b.slug.trim() &&
    a.hidden === b.hidden &&
    trimmed(a.names, locales).join('\u0000') === trimmed(b.names, locales).join('\u0000') &&
    trimmed(a.descriptions, locales).join('\u0000') ===
      trimmed(b.descriptions, locales).join('\u0000')
  );
}

export type FormProblem =
  | { readonly field: 'name'; readonly locale: string }
  | { readonly field: 'description-without-name'; readonly locale: string }
  | { readonly field: 'slug' };

/** The first thing the form must fix before it is sent, or null. */
export function formProblem(form: TagForm, locales: Locales, create: boolean): FormProblem | null {
  if ((form.names[locales.default] ?? '').trim() === '') {
    return { field: 'name', locale: locales.default };
  }
  for (const code of locales.supported) {
    if ((form.descriptions[code] ?? '').trim() !== '' && (form.names[code] ?? '').trim() === '') {
      return { field: 'description-without-name', locale: code };
    }
  }
  const slug = form.slug.trim();
  // A new tag with no address typed lets the API make one from the name.
  if (create && slug === '' && !form.slugTouched) return null;
  return slugOk(slug) ? null : { field: 'slug' };
}

/**
 * The body of a create (POST) or a change (PUT): every name given (the whole list), a description
 * for each language with a name (null clears one), and the address when it was given or changed.
 */
export function bodyOf(
  form: TagForm,
  locales: Locales,
  tag: AdminTag | null,
): {
  readonly names: Record<string, string>;
  readonly descriptions: Record<string, string | null>;
  readonly slug?: string;
} {
  const names: Record<string, string> = {};
  const descriptions: Record<string, string | null> = {};
  for (const code of locales.supported) {
    const name = (form.names[code] ?? '').trim();
    if (name === '') continue;
    names[code] = name;
    const text = (form.descriptions[code] ?? '').trim();
    if (text !== '') descriptions[code] = text;
    else if (tag !== null && (tag.descriptions[code] ?? '') !== '') descriptions[code] = null;
  }
  const slug = form.slug.trim();
  const sendSlug = tag === null ? slug !== '' : slug !== tag.slug;
  return { names, descriptions, ...(sendSlug ? { slug } : {}) };
}

/** How a language reads in the panel's language picker. */
export function localeState(form: TagForm, code: string): 'done' | 'partial' | 'missing' {
  if ((form.names[code] ?? '').trim() === '') return 'missing';
  return (form.descriptions[code] ?? '').trim() === '' ? 'partial' : 'done';
}

/** What a bulk Delete does to the ticked rows: the ones it deletes and the ones it skips. */
export function deletePlan(rows: readonly AdminTag[]): {
  readonly deleting: readonly AdminTag[];
  readonly skipping: readonly AdminTag[];
} {
  return {
    deleting: rows.filter((row) => row.deletable),
    skipping: rows.filter((row) => !row.deletable),
  };
}

/** The active ticked rows a bulk Merge can join (merged ones are skipped). */
export const mergeable = (rows: readonly AdminTag[]): readonly AdminTag[] =>
  rows.filter((row) => row.state === 'active');

/** The tag a merge keeps by default: the one with the most posts, then the name A to Z. */
export function defaultKeep(rows: readonly AdminTag[]): AdminTag | undefined {
  // A shown tag first: keeping a hidden one would leave the merged tags' posts untagged on the site.
  return [...rows].sort(
    (a, b) =>
      Number(a.hidden) - Number(b.hidden) ||
      b.counts.all - a.counts.all ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  )[0];
}

/** The key of the panel's words for a refusal of the tag routes. */
export function errorKey(status: number, code: string): string {
  switch (code) {
    case 'blog.tag-slug-taken':
      return 'slug-taken';
    case 'blog.tag-in-use':
      return 'in-use';
    case 'blog.tag-not-found':
      return 'gone';
    case 'blog.tag-not-active':
      return 'not-active';
    case 'validation.failed':
      return 'invalid';
    case 'access.denied':
      return 'denied';
    case 'request.throttled':
      return 'throttled';
    default:
      return status === 0 || status >= 500 ? 'unreachable' : 'unknown';
  }
}

/** A language's name in English ("English (Australia)"), or its code when it has none. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
