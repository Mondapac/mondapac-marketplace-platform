// The blog categories page (blog upgrade PR 2.1): the category as the taxonomy read answers it
// (docs/modules/blog/notes.md "Category tree"), the two-level tree, the chip filters, where a drag
// or a menu move puts a category, and the edit form. Pure functions, tested without a browser.

import { SLUG_PATTERN } from '../taxonomy/taxonomy-model.ts';

export const API_TAXONOMY = 'blog/admin/taxonomy';
export const API_CATEGORIES = `${API_TAXONOMY}/categories`;

export const CATEGORY_NAME_MAX = 60;
export const SLUG_MAX = 60;
export const TEXT_LIMITS = { description: 300, seoTitle: 70, seoDescription: 160 } as const;

export type TextKey = keyof typeof TEXT_LIMITS;
export type CategoryState = 'active' | 'merged' | 'archived';

export interface CategoryTexts {
  readonly description: string | null;
  readonly seoTitle: string | null;
  readonly seoDescription: string | null;
}

export interface CategoryCounts {
  readonly live: number;
  readonly all: number;
  readonly liveWithSubcategories: number;
  readonly allWithSubcategories: number;
}

/** One category of the admin taxonomy read (every state). */
export interface BlogCategory {
  readonly id: string;
  readonly slug: string;
  readonly position: number;
  readonly parentId: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly texts: Readonly<Record<string, CategoryTexts>>;
  readonly coverImageId: string | null;
  readonly shown: boolean;
  readonly shownOnSite: boolean;
  readonly hiddenByParent: boolean;
  readonly state: CategoryState;
  readonly mergedIntoId: string | null;
  readonly mergedAt: string | null;
  readonly archivedAt: string | null;
  readonly deletable: boolean;
  readonly counts: CategoryCounts;
}

export interface Locales {
  readonly default: string;
  readonly supported: readonly string[];
}

export interface TaxonomyRead {
  readonly categories: readonly BlogCategory[];
  readonly tags: readonly { readonly id: string; readonly slug: string; readonly name: string }[];
  readonly locales?: Locales | null;
}

/** The name in the panel's language, else the Market's main one, else any, else the address. */
export function nameOf(category: BlogCategory, locale: string, defaultLocale: string): string {
  return (
    category.names[locale] ??
    category.names[new Intl.Locale(locale).language] ??
    category.names[defaultLocale] ??
    Object.values(category.names)[0] ??
    category.slug
  );
}

const byPosition = (a: BlogCategory, b: BlogCategory): number =>
  a.position - b.position || a.slug.localeCompare(b.slug);

export const isActive = (category: BlogCategory): boolean => category.state === 'active';

/** The active categories of one level (null: the top level), in order. */
export function levelOf(
  categories: readonly BlogCategory[],
  parentId: string | null,
): BlogCategory[] {
  return categories
    .filter((category) => isActive(category) && category.parentId === parentId)
    .sort(byPosition);
}

/** One row of the list: a category and its depth (0 top level, 1 subcategory). */
export interface TreeRow {
  readonly category: BlogCategory;
  readonly depth: 0 | 1;
}

/** The active tree in order: each top category followed by its subcategories. */
export function treeRows(categories: readonly BlogCategory[]): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const top of levelOf(categories, null)) {
    rows.push({ category: top, depth: 0 });
    for (const child of levelOf(categories, top.id)) rows.push({ category: child, depth: 1 });
  }
  return rows;
}

export const CHIPS = ['hidden', 'no-description', 'merged', 'archived'] as const;
export type Chip = (typeof CHIPS)[number];

/** Whether a category belongs under a chip. Hidden counts a category its parent hides. */
export function inChip(category: BlogCategory, chip: Chip, defaultLocale: string): boolean {
  switch (chip) {
    case 'hidden':
      return isActive(category) && !category.shownOnSite;
    case 'no-description':
      return isActive(category) && (category.texts[defaultLocale]?.description ?? '').trim() === '';
    case 'merged':
      return category.state === 'merged';
    case 'archived':
      return category.state === 'archived';
  }
}

/** How many categories each chip would list. */
export function chipCounts(
  categories: readonly BlogCategory[],
  defaultLocale: string,
): Record<Chip, number> {
  const counts = { hidden: 0, 'no-description': 0, merged: 0, archived: 0 };
  for (const category of categories) {
    for (const chip of CHIPS) if (inChip(category, chip, defaultLocale)) counts[chip] += 1;
  }
  return counts;
}

/** Whether a category matches the search: any of its names or its address. */
export function matches(category: BlogCategory, q: string): boolean {
  const needle = q.trim().toLocaleLowerCase();
  if (needle === '') return true;
  return (
    category.slug.includes(needle) ||
    Object.values(category.names).some((name) => name.toLocaleLowerCase().includes(needle))
  );
}

/**
 * The rows to show. Without a search or chip: the active tree. With one: the active tree cut to the
 * matching categories (a subcategory keeps its depth), or, for Merged and Archived, those
 * categories as a flat list.
 */
export function visibleRows(
  categories: readonly BlogCategory[],
  q: string,
  chip: Chip | null,
  defaultLocale: string,
): TreeRow[] {
  if (chip === 'merged' || chip === 'archived') {
    return categories
      .filter((category) => inChip(category, chip, defaultLocale) && matches(category, q))
      .sort(byPosition)
      .map((category) => ({ category, depth: 0 }));
  }
  return treeRows(categories).filter(
    (row) =>
      matches(row.category, q) && (chip === null || inChip(row.category, chip, defaultLocale)),
  );
}

/** Whether an active category has active subcategories (it cannot go under another). */
export const hasChildren = (categories: readonly BlogCategory[], id: string): boolean =>
  categories.some((category) => isActive(category) && category.parentId === id);

/** Where a moved category goes: its new level and the whole new order of that level. */
export interface ReorderPlan {
  readonly parentId: string | null;
  readonly ids: readonly string[];
  /** 1-based place in its level, and the size of the level, for the announcement. */
  readonly position: number;
  readonly of: number;
}

/** Why a move is refused: a category with subcategories cannot become a subcategory. */
export type MoveRefusal = 'depth' | 'none';

export type MoveResult =
  | { readonly ok: true; readonly plan: ReorderPlan }
  | { readonly ok: false; readonly reason: MoveRefusal };

function planOf(level: readonly string[], parentId: string | null, id: string): MoveResult {
  return {
    ok: true,
    plan: { parentId, ids: level, position: level.indexOf(id) + 1, of: level.length },
  };
}

/** Where a drop on a row puts the category: before it, after it, or as its first subcategory. */
export type Placement = 'before' | 'after' | 'inside';

/**
 * The move of a drop of `id` on the row `overId`. A drop on itself, or one that changes nothing,
 * is 'none'. Inside a subcategory means after it (two levels only).
 */
export function dropPlan(
  categories: readonly BlogCategory[],
  id: string,
  overId: string,
  placement: Placement,
): MoveResult {
  if (id === overId) return { ok: false, reason: 'none' };
  const moved = categories.find((category) => category.id === id);
  const over = categories.find((category) => category.id === overId);
  if (moved === undefined || over === undefined || !isActive(moved) || !isActive(over)) {
    return { ok: false, reason: 'none' };
  }
  const where: Placement = placement === 'inside' && over.parentId !== null ? 'after' : placement;
  const parentId = where === 'inside' ? over.id : over.parentId;
  if (parentId !== null && hasChildren(categories, id)) return { ok: false, reason: 'depth' };
  const level = levelOf(categories, parentId)
    .map((category) => category.id)
    .filter((each) => each !== id);
  if (where === 'inside') level.unshift(id);
  else level.splice(level.indexOf(over.id) + (where === 'after' ? 1 : 0), 0, id);
  const before = levelOf(categories, moved.parentId).map((category) => category.id);
  if (parentId === moved.parentId && before.join() === level.join()) {
    return { ok: false, reason: 'none' };
  }
  return planOf(level, parentId, id);
}

/** Move up or down one place among its siblings; 'none' at the edge. */
export function stepPlan(
  categories: readonly BlogCategory[],
  id: string,
  direction: 'up' | 'down',
): MoveResult {
  const moved = categories.find((category) => category.id === id);
  if (moved === undefined || !isActive(moved)) return { ok: false, reason: 'none' };
  const level = levelOf(categories, moved.parentId).map((category) => category.id);
  const from = level.indexOf(id);
  const to = from + (direction === 'up' ? -1 : 1);
  if (to < 0 || to >= level.length) return { ok: false, reason: 'none' };
  level.splice(from, 1);
  level.splice(to, 0, id);
  return planOf(level, moved.parentId, id);
}

/** Move under a top category (at the end of its subcategories), or to the end of the top level. */
export function underPlan(
  categories: readonly BlogCategory[],
  id: string,
  parentId: string | null,
): MoveResult {
  const moved = categories.find((category) => category.id === id);
  if (moved === undefined || !isActive(moved) || parentId === id) {
    return { ok: false, reason: 'none' };
  }
  if (parentId === moved.parentId) return { ok: false, reason: 'none' };
  if (parentId !== null && hasChildren(categories, id)) return { ok: false, reason: 'depth' };
  const level = levelOf(categories, parentId)
    .map((category) => category.id)
    .filter((each) => each !== id);
  level.push(id);
  return planOf(level, parentId, id);
}

/** Whether a row can be moved one step up and down among its siblings. */
export function edgesOf(
  categories: readonly BlogCategory[],
  id: string,
): { readonly first: boolean; readonly last: boolean } {
  const moved = categories.find((category) => category.id === id);
  if (moved === undefined) return { first: true, last: true };
  const level = levelOf(categories, moved.parentId).map((category) => category.id);
  return { first: level[0] === id, last: level[level.length - 1] === id };
}

/** The address of a name: lowercase letters and digits joined by single hyphens, at most 60. */
export function slugFrom(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/u, '');
}

/** The edit form: every text per language, as typed. */
export interface CategoryForm {
  readonly slug: string;
  /** Whether the address was typed; until then a new category's address follows its name. */
  readonly slugTouched: boolean;
  readonly names: Readonly<Record<string, string>>;
  readonly texts: Readonly<Record<string, Readonly<Record<TextKey, string>>>>;
  readonly parentId: string | null;
  readonly shown: boolean;
  readonly coverImageId: string;
}

export const EMPTY_TEXTS: Readonly<Record<TextKey, string>> = {
  description: '',
  seoTitle: '',
  seoDescription: '',
};

export function blankForm(parentId: string | null = null): CategoryForm {
  return {
    slug: '',
    slugTouched: false,
    names: {},
    texts: {},
    parentId,
    shown: true,
    coverImageId: '',
  };
}

export function formOf(category: BlogCategory, supported: readonly string[]): CategoryForm {
  const names: Record<string, string> = {};
  const texts: Record<string, Record<TextKey, string>> = {};
  for (const locale of supported) {
    const name = category.names[locale];
    if (name !== undefined) names[locale] = name;
    const stored = category.texts[locale];
    if (stored !== undefined) {
      texts[locale] = {
        description: stored.description ?? '',
        seoTitle: stored.seoTitle ?? '',
        seoDescription: stored.seoDescription ?? '',
      };
    }
  }
  return {
    slug: category.slug,
    slugTouched: true,
    names,
    texts,
    parentId: category.parentId,
    shown: category.shown,
    coverImageId: category.coverImageId ?? '',
  };
}

const clean = (value: string | undefined): string => (value ?? '').trim();

/** The same form after trimming, so a typed space is not an unsaved change. */
function canonical(form: CategoryForm, supported: readonly string[]): string {
  return JSON.stringify({
    slug: clean(form.slug),
    names: supported.map((locale) => clean(form.names[locale])),
    texts: supported.map((locale) =>
      (Object.keys(TEXT_LIMITS) as TextKey[]).map((key) => clean(form.texts[locale]?.[key])),
    ),
    parentId: form.parentId,
    shown: form.shown,
    cover: form.coverImageId,
  });
}

export const sameForm = (a: CategoryForm, b: CategoryForm, supported: readonly string[]): boolean =>
  canonical(a, supported) === canonical(b, supported);

/** What stops the form before it is sent: the field and the reason; null when it can go. */
export type FormProblem =
  | { readonly field: 'slug'; readonly locale?: undefined }
  | { readonly field: 'name'; readonly locale: string }
  | { readonly field: 'texts-without-name'; readonly locale: string };

export function formProblem(
  form: CategoryForm,
  locales: Locales,
  create: boolean,
): FormProblem | null {
  if (clean(form.names[locales.default]) === '') {
    return { field: 'name', locale: locales.default };
  }
  const slug = clean(form.slug);
  const slugChanged = create || slug !== '';
  if (slugChanged && (slug.length < 2 || slug.length > SLUG_MAX || !SLUG_PATTERN.test(slug))) {
    return { field: 'slug' };
  }
  // The page texts of a language are kept with its name: texts without a name are refused.
  for (const locale of locales.supported) {
    const texts = form.texts[locale];
    const typed =
      texts !== undefined && (Object.keys(TEXT_LIMITS) as TextKey[]).some((k) => clean(texts[k]));
    if (typed && clean(form.names[locale]) === '') return { field: 'texts-without-name', locale };
  }
  return null;
}

/** The texts of every named language, trimmed (an empty text clears it). */
function textsOf(
  form: CategoryForm,
  locales: Locales,
): Record<string, Record<TextKey, string | null>> {
  const texts: Record<string, Record<TextKey, string | null>> = {};
  for (const locale of locales.supported) {
    if (clean(form.names[locale]) === '') continue;
    const typed = form.texts[locale] ?? EMPTY_TEXTS;
    texts[locale] = {
      description: clean(typed.description) || null,
      seoTitle: clean(typed.seoTitle) || null,
      seoDescription: clean(typed.seoDescription) || null,
    };
  }
  return texts;
}

/**
 * The body of a create (POST categories) or a save (PUT categories/:id). `names` is the whole list.
 * A save sends every other field only when it differs from `base`, the form as last loaded or
 * saved: a field the panel did not change is left out, so a change made meanwhile from the list
 * (the row switch, a drag, Move under) is never sent back.
 */
export function bodyOf(
  form: CategoryForm,
  locales: Locales,
  base: CategoryForm | null,
): Record<string, unknown> {
  const names: Record<string, string> = {};
  for (const locale of locales.supported) {
    const name = clean(form.names[locale]);
    if (name !== '') names[locale] = name;
  }
  const texts = textsOf(form, locales);
  const slug = clean(form.slug);
  const cover = form.coverImageId === '' ? null : form.coverImageId;
  if (base === null) {
    return {
      names,
      texts,
      slug,
      ...(form.parentId === null ? {} : { parentId: form.parentId }),
      shown: form.shown,
      coverImageId: cover,
    };
  }
  const body: Record<string, unknown> = { names };
  if (JSON.stringify(texts) !== JSON.stringify(textsOf(base, locales))) body.texts = texts;
  if (slug !== clean(base.slug)) body.slug = slug;
  if (form.parentId !== base.parentId) body.parentId = form.parentId;
  if (form.shown !== base.shown) body.shown = form.shown;
  if (form.coverImageId !== base.coverImageId) body.coverImageId = cover;
  return body;
}

/**
 * The form after the stored category changed outside the panel (the row switch, a drag, Move
 * under, another save): every field the panel has not changed takes the stored value; a field
 * being edited keeps what was typed.
 */
export function rebaseForm(
  form: CategoryForm,
  base: CategoryForm,
  next: CategoryForm,
  supported: readonly string[],
): CategoryForm {
  const same = (key: keyof CategoryForm): boolean =>
    JSON.stringify(canonicalPart(form, key, supported)) ===
    JSON.stringify(canonicalPart(base, key, supported));
  return {
    slug: same('slug') ? next.slug : form.slug,
    slugTouched: form.slugTouched,
    names: same('names') ? next.names : form.names,
    texts: same('texts') ? next.texts : form.texts,
    parentId: same('parentId') ? next.parentId : form.parentId,
    shown: same('shown') ? next.shown : form.shown,
    coverImageId: same('coverImageId') ? next.coverImageId : form.coverImageId,
  };
}

function canonicalPart(form: CategoryForm, key: keyof CategoryForm, supported: readonly string[]) {
  switch (key) {
    case 'slug':
      return clean(form.slug);
    case 'names':
      return supported.map((locale) => clean(form.names[locale]));
    case 'texts':
      return supported.map((locale) =>
        (Object.keys(TEXT_LIMITS) as TextKey[]).map((k) => clean(form.texts[locale]?.[k])),
      );
    default:
      return form[key];
  }
}

/** How complete a language is in the form: name and description, name only, or nothing. */
export function localeState(
  form: CategoryForm,
  locale: string,
): 'complete' | 'partial' | 'missing' {
  if (clean(form.names[locale]) === '') return 'missing';
  return clean(form.texts[locale]?.description) === '' ? 'partial' : 'complete';
}

/** The error key of a refused call, under `blog.categories.error`. */
export function errorKey(status: number, code: string): string {
  switch (code) {
    case 'blog.category-slug-taken':
      return 'slug-taken';
    case 'blog.category-in-use':
      return 'in-use';
    case 'blog.category-not-found':
      return 'gone';
    case 'blog.category-not-active':
      return 'not-active';
    case 'blog.category-depth':
      return 'depth';
    case 'blog.category-has-subcategories':
      return 'has-subcategories';
    case 'conflict.stale':
      return 'stale';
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
