import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { blockedFields } from '../../../platform/content-filter/content-filter';
import {
  BlogCategoryArchived,
  BlogCategoryDeleted,
  BlogCategoryMerged,
  BlogCategoryMoved,
  BlogCategorySaved,
  BlogCategoryShown,
  BlogCategoryUnmerged,
  BlogTagDeleted,
  BlogTagSaved,
} from '../domain/audit';
import { closedObject, isUuid, problem, uuid } from '../domain/fields';
import type { Problems } from '../domain/fields';
import {
  MAX_CATEGORIES,
  MAX_TAGS,
  NO_TEXTS,
  parseCategory,
  parseTag,
  type CategoryInput,
  type CategoryTexts,
} from '../domain/taxonomy';
import {
  activeChildrenOf,
  countCategories,
  hiddenByParent,
  isActive,
  mergeProblem,
  placementProblem,
  shownOnSite,
  stateOf,
  type CategoryCounts,
  type CategoryState,
} from '../domain/taxonomy-tree';
import type { BlogDependencies } from './blog-dependencies';
import { invalid } from './failures';
import type { BlogFailure } from './failures';
import { adminOf, fieldsOf, policyOf } from './post-support';
import type { CategoryId, CategoryRecord, Stamp, TagId, TagRecord } from './ports/blog.repository';

/** The most categories merged into one target at once. */
const MAX_MERGE = 50;

// Categories and tags of a Market: the editors' vocabulary. Categories form a tree of two levels
// (taxonomy-tree.ts); one in use by a post (any version) is merged or archived instead of deleted,
// and its address may change with the old one kept as a redirect. Everything is audited.

type Categories = readonly CategoryRecord[];

const instant = (value: Temporal.Instant | null): string | null =>
  value === null ? null : value.toString();

/** A category as the admin panel reads it. */
export interface AdminCategoryView {
  readonly id: string;
  readonly slug: string;
  readonly position: number;
  readonly parentId: string | null;
  readonly names: Readonly<Record<string, string>>;
  readonly texts: Readonly<Record<string, CategoryTexts>>;
  readonly coverImageId: string | null;
  /** The editors' switch. */
  readonly shown: boolean;
  /** On the site now: active, its switch on and, for a subcategory, its parent's too. */
  readonly shownOnSite: boolean;
  /** Its own switch is on but its parent is hidden ("Hidden by <parent>"). */
  readonly hiddenByParent: boolean;
  readonly state: CategoryState;
  readonly mergedIntoId: string | null;
  readonly mergedAt: string | null;
  readonly archivedAt: string | null;
  /** No version (retired ones included) names it, it has no subcategory and none is merged into it. */
  readonly deletable: boolean;
  readonly counts: CategoryCounts;
}

/** A category as a seller's editor picks it: active ones only. */
export interface PickCategoryView {
  readonly id: string;
  readonly slug: string;
  readonly position: number;
  readonly parentId: string | null;
  readonly names: Readonly<Record<string, string>>;
}

const NO_COUNTS: CategoryCounts = {
  live: 0,
  all: 0,
  liveWithSubcategories: 0,
  allWithSubcategories: 0,
};

function adminViews(
  categories: Categories,
  facts: {
    readonly counts: ReadonlyMap<string, CategoryCounts>;
    readonly inUse: ReadonlySet<string>;
  },
): AdminCategoryView[] {
  const byId = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
  return categories.map((category) => ({
    id: category.id,
    slug: category.slug,
    position: category.position,
    parentId: category.parentId,
    names: Object.fromEntries(category.names),
    texts: Object.fromEntries(category.texts),
    coverImageId: category.coverImageId,
    shown: category.shown,
    shownOnSite: shownOnSite(category, byId),
    hiddenByParent: hiddenByParent(category, byId),
    state: stateOf(category),
    mergedIntoId: category.mergedIntoId,
    mergedAt: instant(category.mergedAt),
    archivedAt: instant(category.archivedAt),
    deletable:
      !facts.inUse.has(category.id) &&
      !categories.some((c) => c.parentId === category.id || c.mergedIntoId === category.id),
    counts: facts.counts.get(category.id) ?? NO_COUNTS,
  }));
}

/** The admin views of every category, read inside the caller's unit. */
async function readAdminViews(
  deps: BlogDependencies,
  market: MarketContext,
): Promise<AdminCategoryView[]> {
  const categories = await deps.posts.listCategories(market);
  const uses = await deps.posts.categoryUses(market);
  const inUse = await deps.posts.categoriesInUse(market);
  return adminViews(categories, { counts: countCategories(categories, uses), inUse });
}

async function viewOf(
  deps: BlogDependencies,
  market: MarketContext,
  id: CategoryId,
): Promise<AdminCategoryView> {
  const views = await readAdminViews(deps, market);
  return views.find((view) => view.id === id)!;
}

export interface TaxonomyView {
  readonly categories: readonly (AdminCategoryView | PickCategoryView)[];
  readonly tags: readonly { readonly id: string; readonly slug: string; readonly name: string }[];
  /** The Market's languages for category names; null when the Market has no blog settings. */
  readonly locales: {
    readonly default: string;
    readonly supported: readonly string[];
  } | null;
}

/**
 * The categories and tags. An admin reads every category with its state, counts and `deletable`;
 * a seller reads the active categories only (the ones a post may be filed under).
 */
export async function listTaxonomy(
  deps: BlogDependencies,
  context: CallContext,
  input?: { readonly as?: 'admin' | 'seller' },
): Promise<Result<TaxonomyView, BlogFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const policy = policyOf(deps, market);
  const locales =
    policy === null
      ? null
      : { default: policy.defaultLocale, supported: [...policy.supportedLocales] };
  return deps.unitOfWork.run<TaxonomyView, BlogFailure>(
    market,
    async () => {
      const categories: readonly (AdminCategoryView | PickCategoryView)[] =
        input?.as === 'seller'
          ? (await deps.posts.listCategories(market)).filter(isActive).map((category) => ({
              id: category.id,
              slug: category.slug,
              position: category.position,
              parentId: category.parentId,
              names: Object.fromEntries(category.names),
            }))
          : await readAdminViews(deps, market);
      return ok({
        categories,
        tags: (await deps.posts.listTags(market)).map((tag) => ({
          id: tag.id,
          slug: tag.slug,
          name: tag.name,
        })),
        locales,
      });
    },
    { readOnly: true },
  );
}

/** Blocked words in a name or a page text, as field problems. */
function blockedProblems(input: CategoryInput, terms: readonly string[]): Problems {
  const fields: Record<string, string | null> = {};
  for (const [locale, name] of input.names) fields[`names.${locale}`] = name;
  for (const [locale, texts] of input.texts ?? []) {
    for (const key of ['description', 'seoTitle', 'seoDescription'] as const) {
      fields[`texts.${locale}.${key}`] = texts[key];
    }
  }
  return blockedFields(fields, terms).map((path) => ({ path, code: 'blocked-term' }));
}

/** The texts of the locales that keep a name: given ones, or the stored ones, or none. */
function textsFor(
  names: ReadonlyMap<string, string>,
  given: ReadonlyMap<string, CategoryTexts> | null,
  stored: ReadonlyMap<string, CategoryTexts>,
): ReadonlyMap<string, CategoryTexts> {
  const texts = new Map<string, CategoryTexts>();
  for (const locale of names.keys()) {
    texts.set(locale, (given ?? stored).get(locale) ?? NO_TEXTS);
  }
  return texts;
}

const nextPosition = (categories: Categories, parentId: string | null, except?: string): number =>
  categories
    .filter((c) => c.parentId === parentId && c.id !== except && isActive(c))
    .reduce((max, c) => Math.max(max, c.position + 1), 0);

/** A failure for a placement problem of the tree. */
const placementFailure = (code: 'parent-not-found' | 'depth'): BlogFailure =>
  code === 'depth' ? { code: 'blog.category-depth' } : invalid('parentId', 'not-found');

/** The cover must be a picture of the Market's library. */
async function coverProblem(
  deps: BlogDependencies,
  market: MarketContext,
  coverImageId: string | null | undefined,
): Promise<BlogFailure | null> {
  if (coverImageId === undefined || coverImageId === null) return null;
  const known = await deps.media.existing(market, [coverImageId]);
  return known.has(coverImageId) ? null : invalid('coverImageId', 'not-found');
}

/**
 * Whether `slug` is free for category `id` (null: a new one): no other category has it now, and
 * it is no other category's old slug. Its own old slug is free (the redirect is removed).
 */
async function slugFree(
  deps: BlogDependencies,
  market: MarketContext,
  slug: string,
  id: CategoryId | null,
): Promise<boolean> {
  const holder = await deps.posts.findCategoryBySlug(market, slug);
  if (holder !== null && holder.id !== id) return false;
  const redirect = await deps.posts.findCategoryRedirect(market, slug);
  return redirect === null || redirect === id;
}

export async function createCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<AdminCategoryView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  const parsed = parseCategory(input?.body, policy, { slug: 'required' });
  if (parsed.category === null) return err(fieldsOf(parsed.problems));
  const draft = parsed.category;
  const blocked = blockedProblems(draft, policy.blockedTerms);
  if (blocked.length > 0) return err(fieldsOf(blocked));
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminCategoryView, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    if (!(await slugFree(deps, market, draft.slug!, null))) {
      return err({ code: 'blog.category-slug-taken' });
    }
    const categories = await deps.posts.listCategories(market);
    if (categories.length >= MAX_CATEGORIES) return err(invalid('slug', 'limit'));
    const id = deps.ids.next<'BlogCategory'>();
    const parentId = (draft.parentId ?? null) as CategoryId | null;
    const record: CategoryRecord = {
      id,
      slug: draft.slug!,
      position: draft.position ?? nextPosition(categories, parentId),
      names: draft.names,
      texts: textsFor(draft.names, draft.texts, new Map()),
      parentId,
      shown: draft.shown ?? true,
      coverImageId: draft.coverImageId ?? null,
      mergedIntoId: null,
      mergedAt: null,
      archivedAt: null,
    };
    const placement = placementProblem(record, parentId, categories);
    if (placement !== null) return err(placementFailure(placement));
    const cover = await coverProblem(deps, market, record.coverImageId);
    if (cover !== null) return err(cover);
    await deps.posts.insertCategory(market, record, stamp);
    await deps.audit.record(
      context,
      BlogCategorySaved.entry(id, {
        after: {
          created: true,
          localeCount: draft.names.size,
          slugChanged: false,
          parentChanged: false,
        },
      }),
    );
    return ok(await viewOf(deps, market, id));
  });
}

/** Loads an active category for a change, or the refusal. */
async function activeCategory(
  deps: BlogDependencies,
  market: MarketContext,
  raw: unknown,
): Promise<Result<CategoryRecord, BlogFailure>> {
  if (!isUuid(raw)) return err({ code: 'blog.category-not-found' });
  const found = await deps.posts.findCategory(market, raw as CategoryId);
  if (found === null) return err({ code: 'blog.category-not-found' });
  if (!isActive(found)) return err({ code: 'blog.category-not-active' });
  return ok(found);
}

/**
 * Changes a category: names and page texts, address (the old one becomes a redirect), parent
 * (two levels), position, switch and cover. A merged or archived category is not edited.
 */
export async function updateCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown; readonly body: unknown },
): Promise<Result<AdminCategoryView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const policy = policyOf(deps, market);
  if (policy === null) return err({ code: 'blog.unavailable' });
  if (!isUuid(input?.category)) return err({ code: 'blog.category-not-found' });
  const parsed = parseCategory(input.body, policy, { slug: 'optional' });
  if (parsed.category === null) return err(fieldsOf(parsed.problems));
  const draft = parsed.category;
  const blocked = blockedProblems(draft, policy.blockedTerms);
  if (blocked.length > 0) return err(fieldsOf(blocked));
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminCategoryView, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    const loaded = await activeCategory(deps, market, input.category);
    if (!loaded.ok) return loaded;
    const found = loaded.value;
    const categories = await deps.posts.listCategories(market);
    const parentId =
      draft.parentId === undefined ? found.parentId : (draft.parentId as CategoryId | null);
    const parentChanged = parentId !== found.parentId;
    if (parentChanged) {
      const placement = placementProblem(found, parentId, categories);
      if (placement !== null) return err(placementFailure(placement));
    }
    const slug = draft.slug ?? found.slug;
    const slugChanged = slug !== found.slug;
    if (slugChanged && !(await slugFree(deps, market, slug, found.id))) {
      return err({ code: 'blog.category-slug-taken' });
    }
    const coverImageId = draft.coverImageId === undefined ? found.coverImageId : draft.coverImageId;
    if (coverImageId !== found.coverImageId) {
      const cover = await coverProblem(deps, market, coverImageId);
      if (cover !== null) return err(cover);
    }
    const record: CategoryRecord = {
      ...found,
      slug,
      names: draft.names,
      texts: textsFor(draft.names, draft.texts, found.texts),
      parentId,
      position:
        draft.position ??
        (parentChanged ? nextPosition(categories, parentId, found.id) : found.position),
      shown: draft.shown ?? found.shown,
      coverImageId,
    };
    if (slugChanged) {
      // Its own old slug taken back is no longer a redirect; the slug it leaves becomes one.
      await deps.posts.removeCategoryRedirect(market, slug);
    }
    await deps.posts.saveCategory(market, record, stamp);
    if (slugChanged) {
      await deps.posts.addCategoryRedirect(
        market,
        { id: deps.ids.next<'BlogCategoryRedirect'>(), fromSlug: found.slug, categoryId: found.id },
        stamp.at,
      );
    }
    await deps.audit.record(
      context,
      BlogCategorySaved.entry(found.id, {
        after: { created: false, localeCount: draft.names.size, slugChanged, parentChanged },
      }),
    );
    return ok(await viewOf(deps, market, found.id));
  });
}

/** The row switch "Shown on site": saved at once (the panel offers Undo by switching back). */
export async function showCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown; readonly body: unknown },
): Promise<Result<AdminCategoryView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const body = input?.body;
  if (!closedObject(problems, '', body, ['shown'])) return err(fieldsOf(problems));
  if (typeof body.shown !== 'boolean') {
    return err(invalid('shown', body.shown === undefined ? 'required' : 'type'));
  }
  const shown = body.shown;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminCategoryView, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    const loaded = await activeCategory(deps, market, input.category);
    if (!loaded.ok) return loaded;
    const found = loaded.value;
    if (found.shown !== shown) {
      await deps.posts.patchCategory(market, found.id, { shown }, stamp);
      await deps.audit.record(context, BlogCategoryShown.entry(found.id, { after: { shown } }));
    }
    return ok(await viewOf(deps, market, found.id));
  });
}

/**
 * Puts the active categories of one level in order, moving any of them there from another level
 * (drag, Move up/down, Move under…). `ids` is the whole new order of that level: an active
 * category already there and left out means the list was stale (409 `conflict.stale`).
 */
export async function reorderCategories(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<{ readonly categories: readonly AdminCategoryView[] }, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const body = input?.body;
  if (!closedObject(problems, '', body, ['parentId', 'ids'])) return err(fieldsOf(problems));
  let parentId: CategoryId | null = null;
  if (body.parentId !== null && body.parentId !== undefined) {
    if (!isUuid(body.parentId)) problem(problems, 'parentId', 'format');
    else parentId = body.parentId as CategoryId;
  }
  const ids: CategoryId[] = [];
  if (!Array.isArray(body.ids))
    problem(problems, 'ids', body.ids === undefined ? 'required' : 'type');
  else if (body.ids.length === 0 || body.ids.length > MAX_CATEGORIES)
    problem(problems, 'ids', 'length');
  else {
    for (const [index, id] of body.ids.entries()) {
      if (!isUuid(id)) problem(problems, `ids[${index}]`, 'format');
      else if (ids.includes(id as CategoryId)) problem(problems, `ids[${index}]`, 'duplicate');
      else ids.push(id as CategoryId);
    }
  }
  if (problems.length > 0) return err(fieldsOf(problems));
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<{ readonly categories: readonly AdminCategoryView[] }, BlogFailure>(
    market,
    async () => {
      await deps.posts.lockCategories(market);
      const categories = await deps.posts.listCategories(market);
      const byId = new Map<string, CategoryRecord>(categories.map((c) => [c.id, c]));
      for (const [index, id] of ids.entries()) {
        const category = byId.get(id);
        if (category === undefined) return err(invalid(`ids[${index}]`, 'not-found'));
        if (!isActive(category)) return err({ code: 'blog.category-not-active' });
        const placement = placementProblem(category, parentId, categories);
        if (placement !== null) return err(placementFailure(placement));
      }
      const left = categories.filter(
        (c) => c.parentId === parentId && isActive(c) && !ids.includes(c.id),
      );
      if (left.length > 0) return err({ code: 'conflict.stale' });
      for (const [position, id] of ids.entries()) {
        const category = byId.get(id)!;
        if (category.parentId === parentId && category.position === position) continue;
        await deps.posts.patchCategory(market, id, { parentId, position }, stamp);
        await deps.audit.record(
          context,
          BlogCategoryMoved.entry(id, { after: { parentId, position } }),
        );
      }
      return ok({ categories: await readAdminViews(deps, market) });
    },
  );
}

/**
 * Merges categories into one target: the sources' posts show under the target, their addresses
 * lead to it, and an open draft moves to it at its next save. Nothing of a version changes. Earlier
 * merges into a source now point at the target (one step); a source's subcategories move under the
 * target. Undone per source with `unmergeCategory`.
 */
export async function mergeCategories(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<AdminCategoryView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const problems: Problems = [];
  const body = input?.body;
  if (!closedObject(problems, '', body, ['targetId', 'sourceIds'])) return err(fieldsOf(problems));
  const targetId = uuid(problems, 'targetId', body.targetId) as CategoryId | null;
  const sourceIds: CategoryId[] = [];
  if (!Array.isArray(body.sourceIds)) {
    problem(problems, 'sourceIds', body.sourceIds === undefined ? 'required' : 'type');
  } else if (body.sourceIds.length === 0 || body.sourceIds.length > MAX_MERGE) {
    problem(problems, 'sourceIds', 'length');
  } else {
    for (const [index, id] of body.sourceIds.entries()) {
      if (!isUuid(id)) problem(problems, `sourceIds[${index}]`, 'format');
      else if (sourceIds.includes(id as CategoryId)) {
        problem(problems, `sourceIds[${index}]`, 'duplicate');
      } else sourceIds.push(id as CategoryId);
    }
  }
  if (problems.length > 0 || targetId === null) return err(fieldsOf(problems));
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminCategoryView, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    const categories = await deps.posts.listCategories(market);
    const refused = mergeProblem(targetId, sourceIds, categories);
    if (refused !== null) {
      if (refused.code === 'depth') return err({ code: 'blog.category-depth' });
      if (refused.code === 'not-active') return err({ code: 'blog.category-not-active' });
      return err(invalid(refused.path, refused.code));
    }
    let position = nextPosition(categories, targetId);
    for (const sourceId of sourceIds) {
      for (const child of activeChildrenOf(sourceId, categories)) {
        await deps.posts.patchCategory(
          market,
          child.id as CategoryId,
          { parentId: targetId, position },
          stamp,
        );
        position += 1;
        await deps.audit.record(
          context,
          BlogCategoryMoved.entry(child.id as CategoryId, {
            after: { parentId: targetId, position: position - 1 },
          }),
        );
      }
    }
    for (const sourceId of sourceIds) {
      await deps.posts.repointMerged(market, sourceId, targetId, stamp);
      await deps.posts.patchCategory(
        market,
        sourceId,
        { mergedIntoId: targetId, mergedAt: stamp.at },
        stamp,
      );
      await deps.audit.record(
        context,
        BlogCategoryMerged.entry(sourceId, { after: { mergedIntoId: targetId } }),
      );
    }
    return ok(await viewOf(deps, market, targetId));
  });
}

/** Where a category that comes back (Undo merge, Restore) sits: under its parent if it still can. */
function returningParent(category: CategoryRecord, categories: Categories): CategoryId | null {
  if (category.parentId === null) return null;
  return placementProblem(
    { ...category, mergedIntoId: null, archivedAt: null },
    category.parentId,
    categories,
  ) === null
    ? category.parentId
    : null;
}

/**
 * Undoes a merge: the pointer is cleared, so the category's posts and its address are its own
 * again. Open drafts saved meanwhile were moved to the target and stay there; their count is
 * answered (open drafts in the target saved since the merge, which may include drafts that were
 * in the target already).
 */
export async function unmergeCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown },
): Promise<
  Result<
    {
      readonly category: AdminCategoryView;
      readonly draftsSavedSinceMerge: number;
      readonly movedToTopLevel: boolean;
    },
    BlogFailure
  >
> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  if (!isUuid(input?.category)) return err({ code: 'blog.category-not-found' });
  const id = input.category as CategoryId;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<
    {
      readonly category: AdminCategoryView;
      readonly draftsSavedSinceMerge: number;
      readonly movedToTopLevel: boolean;
    },
    BlogFailure
  >(market, async () => {
    await deps.posts.lockCategories(market);
    const found = await deps.posts.findCategory(market, id);
    if (found === null) return err({ code: 'blog.category-not-found' });
    if (found.mergedIntoId === null || found.mergedAt === null)
      return err({ code: 'blog.wrong-state' });
    const categories = await deps.posts.listCategories(market);
    const parentId = returningParent(found, categories);
    const drafts = await deps.posts.countDraftsSavedSince(
      market,
      found.mergedIntoId,
      found.mergedAt,
    );
    await deps.posts.patchCategory(
      market,
      id,
      {
        mergedIntoId: null,
        mergedAt: null,
        parentId,
        position: nextPosition(categories, parentId, found.id),
      },
      stamp,
    );
    await deps.audit.record(
      context,
      BlogCategoryUnmerged.entry(id, { after: { mergedIntoId: found.mergedIntoId } }),
    );
    return ok({
      category: await viewOf(deps, market, id),
      draftsSavedSinceMerge: drafts,
      movedToTopLevel: parentId !== found.parentId,
    });
  });
}

/**
 * Archives a category in use that has no successor: it leaves the site and the editor's picker
 * and its posts show without a category. Its active subcategories must be moved, merged or
 * archived first (409 `blog.category-has-subcategories`).
 */
export async function archiveCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown },
): Promise<Result<AdminCategoryView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<AdminCategoryView, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    const loaded = await activeCategory(deps, market, input?.category);
    if (!loaded.ok) return loaded;
    const found = loaded.value;
    const categories = await deps.posts.listCategories(market);
    if (activeChildrenOf(found.id, categories).length > 0) {
      return err({ code: 'blog.category-has-subcategories' });
    }
    await deps.posts.patchCategory(market, found.id, { archivedAt: stamp.at }, stamp);
    await deps.audit.record(
      context,
      BlogCategoryArchived.entry(found.id, { after: { archived: true } }),
    );
    return ok(await viewOf(deps, market, found.id));
  });
}

/** Restores an archived category, under its parent when that one can still hold it. */
export async function restoreCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown },
): Promise<
  Result<{ readonly category: AdminCategoryView; readonly movedToTopLevel: boolean }, BlogFailure>
> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  if (!isUuid(input?.category)) return err({ code: 'blog.category-not-found' });
  const id = input.category as CategoryId;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<
    { readonly category: AdminCategoryView; readonly movedToTopLevel: boolean },
    BlogFailure
  >(market, async () => {
    await deps.posts.lockCategories(market);
    const found = await deps.posts.findCategory(market, id);
    if (found === null) return err({ code: 'blog.category-not-found' });
    if (found.archivedAt === null) return err({ code: 'blog.wrong-state' });
    const categories = await deps.posts.listCategories(market);
    const parentId = returningParent(found, categories);
    await deps.posts.patchCategory(
      market,
      id,
      { archivedAt: null, parentId, position: nextPosition(categories, parentId, found.id) },
      stamp,
    );
    await deps.audit.record(
      context,
      BlogCategoryArchived.entry(id, { after: { archived: false } }),
    );
    return ok({
      category: await viewOf(deps, market, id),
      movedToTopLevel: parentId !== found.parentId,
    });
  });
}

/**
 * Deletes a category no version (retired ones included) names, with no subcategory and nothing
 * merged into it. Its old addresses go with it.
 */
export async function deleteCategory(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly category: unknown },
): Promise<Result<{ readonly deleted: true }, BlogFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  if (!isUuid(input?.category)) return err({ code: 'blog.category-not-found' });
  const id = input.category as CategoryId;
  return deps.unitOfWork.run<{ readonly deleted: true }, BlogFailure>(market, async () => {
    await deps.posts.lockCategories(market);
    if ((await deps.posts.findCategory(market, id)) === null) {
      return err({ code: 'blog.category-not-found' });
    }
    const categories = await deps.posts.listCategories(market);
    if (categories.some((c) => c.parentId === id)) {
      return err({ code: 'blog.category-has-subcategories' });
    }
    if (categories.some((c) => c.mergedIntoId === id)) return err({ code: 'blog.category-in-use' });
    if (await deps.posts.categoryInUse(market, id)) return err({ code: 'blog.category-in-use' });
    await deps.posts.deleteCategory(market, id);
    await deps.audit.record(context, BlogCategoryDeleted.entry(id, { after: { deleted: true } }));
    return ok({ deleted: true });
  });
}

type TagView = { readonly id: string; readonly slug: string; readonly name: string };

export async function createTag(
  deps: BlogDependencies,
  context: CallContext,
  input: { readonly body: unknown },
): Promise<Result<TagView, BlogFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const { market } = context;
  const parsed = parseTag(input?.body);
  if (parsed.tag === null) return err(fieldsOf(parsed.problems));
  const draft = parsed.tag;
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<TagView, BlogFailure>(market, async () => {
    if ((await deps.posts.findTagBySlug(market, draft.slug)) !== null) {
      return err({ code: 'blog.tag-slug-taken' });
    }
    if ((await deps.posts.listTags(market)).length >= MAX_TAGS)
      return err(invalid('name', 'limit'));
    const record: TagRecord = {
      id: deps.ids.next<'BlogTag'>(),
      slug: draft.slug,
      name: draft.name,
    };
    await deps.posts.insertTag(market, record, stamp);
    await deps.audit.record(context, BlogTagSaved.entry(record.id, { after: { created: true } }));
    return ok({ id: record.id, slug: record.slug, name: record.name });
  });
}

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
    const found = await deps.posts.findTags(market, [id]);
    if (found.length === 0) return err({ code: 'blog.tag-not-found' });
    if (await deps.posts.tagInUse(market, id)) return err({ code: 'blog.tag-in-use' });
    await deps.posts.deleteTag(market, id);
    await deps.audit.record(context, BlogTagDeleted.entry(id, { after: { deleted: true } }));
    return ok({ deleted: true });
  });
}
