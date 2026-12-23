import { at, closedObject, isRecord, isUuid, plainText, problem } from './fields';
import type { Problems } from './fields';

// Categories (a name and page texts per Market locale, in a tree of two levels, see
// taxonomy-tree.ts) and tags (one name). A category's slug may change: the old one stays a
// redirect. A tag's slug is made once from its name.

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/u;

export const CATEGORY_NAME_MAX = 60;
export const CATEGORY_TEXT_LIMITS = {
  description: 300,
  seoTitle: 70,
  seoDescription: 160,
} as const;
export const TAG_NAME_MAX = 40;
export const MAX_CATEGORIES = 200;
export const MAX_TAGS = 2000;

function slugOf(problems: Problems, path: string, value: unknown, min: number, max: number) {
  if (typeof value !== 'string') {
    problem(problems, path, value === undefined ? 'required' : 'type');
    return null;
  }
  const slug = value.trim();
  if (slug.length < min || slug.length > max) {
    problem(problems, path, 'length');
    return null;
  }
  if (!SLUG.test(slug)) {
    problem(problems, path, 'format');
    return null;
  }
  return slug;
}

/** The page texts of a category in one locale; each may be absent (null). */
export interface CategoryTexts {
  readonly description: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
}

export const NO_TEXTS: CategoryTexts = { description: null, seoTitle: null, seoDescription: null };

const CATEGORY_KEYS = [
  'slug',
  'names',
  'texts',
  'position',
  'parentId',
  'shown',
  'coverImageId',
] as const;

export interface CategoryInput {
  /** Null on an update that leaves the address as it is. */
  readonly slug: string | null;
  readonly names: ReadonlyMap<string, string>;
  /** Locale to page texts (only locales that have a name); null: leave them as they are. */
  readonly texts: ReadonlyMap<string, CategoryTexts> | null;
  /** Null: at the end of its level (create) or where it is (update). */
  readonly position: number | null;
  /** Undefined: where it is (update) or top level (create); null: top level. */
  readonly parentId: string | null | undefined;
  /** Null: as it is (update) or shown (create). */
  readonly shown: boolean | null;
  /** Undefined: as it is (update) or none (create); null: none. */
  readonly coverImageId: string | null | undefined;
}

function uuidOrNull(problems: Problems, path: string, value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!isUuid(value)) {
    problem(problems, path, typeof value === 'string' ? 'format' : 'type');
    return undefined;
  }
  return value;
}

/**
 * A category as the admin sends it. `names` must hold the Market's default locale and may hold
 * only supported locales (Market config), so a category is never nameless in the language buyers
 * read; it is the whole list (a locale left out loses its name and texts). `texts` may name only
 * locales of `names`. The slug is required on create and optional on update.
 */
export function parseCategory(
  input: unknown,
  markets: { readonly defaultLocale: string; readonly supportedLocales: readonly string[] },
  options: { readonly slug: 'required' | 'optional' },
): { readonly category: CategoryInput | null; readonly problems: Problems } {
  const problems: Problems = [];
  if (!closedObject(problems, '', input, CATEGORY_KEYS)) return { category: null, problems };
  let slug: string | null = null;
  if (options.slug === 'required' || input.slug !== undefined) {
    slug = slugOf(problems, 'slug', input.slug, 2, 60);
  }
  const names = new Map<string, string>();
  if (!isRecord(input.names)) {
    problem(problems, 'names', input.names === undefined ? 'required' : 'type');
  } else {
    for (const [locale, value] of Object.entries(input.names)) {
      const path = at('names', locale.slice(0, 35));
      if (!LOCALE.test(locale) || !markets.supportedLocales.includes(locale)) {
        problem(problems, path, 'locale');
        continue;
      }
      const name = plainText(problems, path, value, { max: CATEGORY_NAME_MAX });
      if (name !== null) names.set(locale, name);
    }
    if (!names.has(markets.defaultLocale) && !problems.some((p) => p.path.startsWith('names'))) {
      problem(problems, at('names', markets.defaultLocale), 'required');
    }
  }
  let texts: Map<string, CategoryTexts> | null = null;
  if (input.texts !== undefined) {
    if (!isRecord(input.texts)) problem(problems, 'texts', 'type');
    else {
      texts = new Map();
      for (const [locale, value] of Object.entries(input.texts)) {
        const path = at('texts', locale.slice(0, 35));
        if (!isRecord(input.names) || !(locale in input.names)) {
          problem(problems, path, 'locale');
          continue;
        }
        if (!closedObject(problems, path, value, ['description', 'seoTitle', 'seoDescription'])) {
          continue;
        }
        const text = (key: keyof CategoryTexts) =>
          plainText(problems, at(path, key), value[key], {
            max: CATEGORY_TEXT_LIMITS[key],
            optional: true,
          });
        texts.set(locale, {
          description: text('description'),
          seoTitle: text('seoTitle'),
          seoDescription: text('seoDescription'),
        });
      }
    }
  }
  let position: number | null = null;
  if (input.position !== undefined) {
    if (
      !Number.isInteger(input.position) ||
      (input.position as number) < 0 ||
      (input.position as number) > 10000
    ) {
      problem(problems, 'position', 'value');
    } else position = input.position as number;
  }
  const parentId = uuidOrNull(problems, 'parentId', input.parentId);
  let shown: boolean | null = null;
  if (input.shown !== undefined) {
    if (typeof input.shown !== 'boolean') problem(problems, 'shown', 'type');
    else shown = input.shown;
  }
  const coverImageId = uuidOrNull(problems, 'coverImageId', input.coverImageId);
  if (problems.length > 0) return { category: null, problems };
  return {
    category: { slug, names, texts, position, parentId, shown, coverImageId },
    problems,
  };
}

export interface TagInput {
  readonly name: string;
  readonly slug: string;
}

export function parseTag(input: unknown): {
  readonly tag: TagInput | null;
  readonly problems: Problems;
} {
  const problems: Problems = [];
  if (!closedObject(problems, '', input, ['name', 'slug'])) return { tag: null, problems };
  const name = plainText(problems, 'name', input.name, { max: TAG_NAME_MAX });
  let slug: string | null = null;
  if (input.slug !== undefined) slug = slugOf(problems, 'slug', input.slug, 2, 40);
  else if (name !== null) {
    slug = name
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 40)
      .replace(/-+$/u, '');
    if (slug.length < 2) problem(problems, 'slug', 'required');
  }
  if (problems.length > 0 || name === null || slug === null) return { tag: null, problems };
  return { tag: { name, slug }, problems };
}
