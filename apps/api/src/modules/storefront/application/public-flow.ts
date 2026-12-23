import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isSlug, type Linked, type Seo } from '../domain/page-settings';
import { readContent, servedLayout, type ServedSection } from '../domain/layout';
import { defaultPlacements, servedSlots, type ServedSlot } from '../domain/placements';
import { leftMenuNeeds, withLeftMenuLinks, type LeftMenuFacts } from '../domain/left-menu';
import { isLegalPage, NAVIGATION_KEY, SYSTEM_PAGES, templateOf } from '../domain/templates';
import type { PageRecord } from './ports/page.repository';
import type {
  PublishedNavigationDependencies,
  StorefrontDependencies,
} from './storefront-dependencies';
import { slotsInLanguage, translationPrefixOf } from './page-translation-flow';
import { withLibraryPaths } from './module-images';

// What a buyer with no session reads (content-management analysis 8): the published layout of a
// system page, of a live dynamic page, or of the approved navigation. Only published or approved
// versions are ever answered; a system page never published answers its template's defaults, so
// the site works before anyone edits it. A dynamic page is live while it is published, not
// archived and inside its live window; an old or archived slug answers where to go instead. The
// answer holds layout and settings only: product, category and seller data are read by the buyer
// app from their own routes, so they are re-checked on every read.

export type PublicFailure = { readonly code: 'storefront.page-not-found' };

export interface PublishedPageView {
  /**
   * The page's id, which the storefront names when it reports blocks shown or clicked (engagement
   * block counts). null for a system page that was never published (the template's defaults).
   */
  readonly id: string | null;
  readonly kind: 'system' | 'dynamic';
  readonly key: string | null;
  readonly slug: string | null;
  readonly templateKey: string;
  /** null for a system page: the buyer app names it in the buyer's language. */
  readonly title: string | null;
  readonly seo: Seo;
  readonly linked: Linked | null;
  /** null: the template's defaults (never published). */
  readonly versionNo: number | null;
  readonly publishedAt: Temporal.Instant | null;
  readonly slots: readonly ServedSlot[];
  /**
   * Sections and columns (page editor PR 2.1), per slot, shown sections only; each column names
   * ids of the same slot's `slots[].modules`. null: draw the slots as one column, as before.
   */
  readonly layout: Readonly<Record<string, readonly ServedSection[]>> | null;
  /** The key prefix of the page's translatable texts, or null: server-side only, never answered. */
  readonly textPrefix: string | null;
  /**
   * The language the slots' texts (and section titles) are in when a translated page is read in a Published
   * language that has translations of it; null: the texts as the admin wrote them.
   */
  readonly language?: string | null;
}

export type PublishedAnswer =
  | { readonly kind: 'page'; readonly page: PublishedPageView }
  /** The slug is an old or archived one: the buyer app sends the buyer to `to` (a site path). */
  | { readonly kind: 'redirect'; readonly to: string };

const notFound = (): Result<never, PublicFailure> => err({ code: 'storefront.page-not-found' });

export function live(page: PageRecord, now: Temporal.Instant): boolean {
  if (page.archivedAt !== null) return false;
  if (page.startsAt !== null && Temporal.Instant.compare(now, page.startsAt) < 0) return false;
  return page.endsAt === null || Temporal.Instant.compare(now, page.endsAt) < 0;
}

async function publishedView(
  deps: StorefrontDependencies,
  context: CallContext,
  page: PageRecord,
): Promise<PublishedPageView | null> {
  const published = await deps.pages.findPublished(context.market, page.id);
  if (published === null) return null;
  const template = templateOf(page.templateKey);
  const content = readContent(template, published, isLegalPage(page));
  return {
    id: page.id,
    kind: page.kind,
    key: page.systemKey,
    slug: page.slug,
    templateKey: page.templateKey,
    title: page.kind === 'system' ? null : page.title,
    seo: page.seo,
    linked: page.linked,
    versionNo: published.versionNo,
    publishedAt: published.publishedAt,
    slots: await withLibraryPaths(
      deps,
      context,
      servedSlots(template, content.placements, content.shown),
    ),
    layout: content.layout === null ? null : servedLayout(content.layout, content.placements),
    textPrefix: translationPrefixOf(page),
  };
}

function defaultView(key: string): PublishedPageView {
  const definition = SYSTEM_PAGES.get(key)!;
  const template = templateOf(definition.templateKey);
  let n = 0;
  return {
    id: null,
    kind: 'system',
    key,
    slug: null,
    templateKey: template.key,
    title: null,
    seo: {},
    linked: null,
    versionNo: null,
    publishedAt: null,
    slots: servedSlots(
      template,
      defaultPlacements(template, { title: key }, () => `default-${(n += 1)}`),
    ),
    layout: null,
    textPrefix: null,
  };
}

/**
 * The ids of the enabled placements of the page's published version, when the page is live now.
 * Empty in every other case (no such page in the Market, no published version, archived, outside
 * its live window), so a caller cannot tell an unknown page from an unserved one.
 */
export async function servedPlacementIds(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly pageId: Id<'StorefrontPage'> },
): Promise<Result<ReadonlySet<string>, never>> {
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReadonlySet<string>, never>(
    context.market,
    async () => {
      const page = await deps.pages.findPage(context.market, input.pageId);
      if (page === null || !live(page, now)) return ok(new Set<string>());
      const published = await deps.pages.findPublished(context.market, page.id);
      if (published === null) return ok(new Set<string>());
      const template = templateOf(page.templateKey);
      const content = readContent(template, published, isLegalPage(page));
      const slots = servedSlots(template, content.placements, content.shown);
      return ok(new Set(slots.flatMap((slot) => slot.modules.map((entry) => entry.id))));
    },
    { readOnly: true },
  );
}

/** The published layout of a system page (the navigation has its own read). */
export async function viewPublishedSystemPage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly key: unknown; readonly language?: unknown },
  navigation = false,
): Promise<Result<PublishedAnswer, PublicFailure>> {
  const key = navigation ? NAVIGATION_KEY : input?.key;
  if (typeof key !== 'string' || !SYSTEM_PAGES.has(key)) return notFound();
  if (!navigation && key === NAVIGATION_KEY) return notFound();
  const read = await deps.unitOfWork.run<PublishedPageView, PublicFailure>(
    context.market,
    async () => {
      const page = await deps.pages.findSystemPage(context.market, key);
      const view = page === null ? null : await publishedView(deps, context, page);
      return ok(view ?? defaultView(key));
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  // After the unit: the translations are languages' own read (units do not nest).
  const translated = navigation
    ? { slots: read.value.slots, layout: read.value.layout, language: null }
    : await slotsInLanguage(deps, context, read.value, input?.language);
  return ok({
    kind: 'page',
    page: {
      ...read.value,
      slots: translated.slots,
      layout: translated.layout,
      language: translated.language,
    },
  });
}

/**
 * The approved navigation as buyers get it: the left menu's entries carry a ready address and the
 * ones that lead nowhere now are left out (../domain/left-menu). Asked again on every read and
 * never kept, so a link leaves the menu with its page or category, without a new version.
 */
export async function viewPublishedNavigation(
  deps: PublishedNavigationDependencies,
  context: CallContext,
): Promise<Result<PublishedAnswer, PublicFailure>> {
  const read = await viewPublishedSystemPage(deps, context, { key: null }, true);
  if (!read.ok || read.value.kind !== 'page') return read;
  const { page } = read.value;
  const needs = leftMenuNeeds(page.slots);
  const now = deps.clock.now();
  const [pages, categories] = await Promise.all([
    deps.unitOfWork.run<Pick<LeftMenuFacts, 'publishedInfoPages' | 'landingSlugs'>, never>(
      context.market,
      async () =>
        ok({
          publishedInfoPages: new Set(
            await deps.pages.publishedSystemKeys(context.market, needs.infoPages),
          ),
          landingSlugs: await deps.pages.liveLandingSlugs(context.market, needs.landingPages, now),
        }),
      { readOnly: true },
    ),
    // Outside any unit: catalog's own read. Null (it could not answer) hides the category links.
    needs.categories ? deps.menuTargets.categories(context) : [],
  ]);
  if (!pages.ok) return pages;
  return ok({
    kind: 'page',
    page: {
      ...page,
      slots: withLeftMenuLinks(page.slots, {
        ...pages.value,
        categories: categories === null ? null : new Map(categories.map((row) => [row.id, row])),
      }),
    },
  });
}

/** The published layout of a live dynamic page at `/l/<slug>`, or where an old slug now goes. */
export async function viewPublishedDynamicPage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly slug: unknown; readonly language?: unknown },
): Promise<Result<PublishedAnswer, PublicFailure>> {
  const slug = input?.slug;
  if (!isSlug(slug)) return notFound();
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<PublishedAnswer, PublicFailure>(
    context.market,
    async () => {
      const page = await deps.pages.findBySlug(context.market, slug);
      if (page !== null) {
        if (page.archivedAt !== null) {
          return page.archivedRedirect === null
            ? notFound()
            : ok({ kind: 'redirect', to: page.archivedRedirect });
        }
        if (!live(page, now)) return notFound();
        const view = await publishedView(deps, context, page);
        return view === null ? notFound() : ok({ kind: 'page', page: view });
      }
      const target = await deps.pages.findRedirect(context.market, slug);
      if (target === null) return notFound();
      const current = await deps.pages.findPage(context.market, target);
      if (current === null || current.slug === null) return notFound();
      if (current.archivedAt !== null) {
        return current.archivedRedirect === null
          ? notFound()
          : ok({ kind: 'redirect', to: current.archivedRedirect });
      }
      // Only to a page buyers can see now, so an old slug never tells of an unpublished one.
      if (!live(current, now)) return notFound();
      if ((await deps.pages.findPublished(context.market, current.id)) === null) return notFound();
      return ok({ kind: 'redirect', to: `/l/${current.slug}` });
    },
    { readOnly: true },
  );
  if (!read.ok || read.value.kind !== 'page') return read;
  // After the unit: the translations are languages' own read (units do not nest).
  const translated = await slotsInLanguage(deps, context, read.value.page, input?.language);
  return ok({
    kind: 'page',
    page: {
      ...read.value.page,
      slots: translated.slots,
      layout: translated.layout,
      language: translated.language,
    },
  });
}
