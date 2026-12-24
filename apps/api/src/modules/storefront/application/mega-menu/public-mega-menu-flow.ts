import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../../domain/fields';
import { menuImages, menuTargets, type MenuDocument } from '../../domain/mega-menu';
import { menuOfPage, menuPageTargets, type MenuPage } from '../../domain/mega-menu-pages';
import {
  menuTextPrefix,
  menuTextsOf,
  publicMenuOf,
  type PublicMenuItem,
} from '../../domain/mega-menu-public';
import type { SiteCategory } from '../../domain/site-links';
import { sitePlaceOf, type SitePlace } from '../../domain/site-paths';
import { BriefMemory } from '../brief-memory';
import { landingPageSummaries } from '../page-flow';
import { slideImagePath } from '../slide-images/slide-image';
import type { PublicMegaMenuDependencies } from '../storefront-dependencies';
import { siteCatalogFacts, targetPageFacts } from '../target-facts';
import { withOpenPages } from '../plan-pages';

// The mega menu a page of the buyer site shows (mega menu design v6, sections 8 and 9, PR 1.3),
// with no session. The switch, the default menu and the page's own choice are read on every
// request, so they act at once. What a menu's links lead to is asked of its owners and kept in the
// process for a few seconds (`MENU_MEMORY_MS`): a product or category that goes away leaves the
// menu with no publish. The buyer site keeps an answer at most 45 seconds more, so nothing is
// older than 60.

const logger = new Logger('StorefrontPublicMegaMenu');

/** How long a menu's drawn form and the category tree are reused. */
export const MENU_MEMORY_MS = 15_000;
/** Menus x languages of the Markets this process serves; more only means more reads. */
const MENUS_KEPT = 300;
const TREES_KEPT = 50;
/** How far back a published version is looked for when the newest cannot be read. */
const LOOK_BACK = 10;

/** A language code as the languages module writes it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

export interface PublicMegaMenu {
  readonly id: string;
  /** The published version it was drawn from. */
  readonly version: number;
  /** The language whose translations were used; null: the default language's texts. */
  readonly language: string | null;
  readonly items: readonly PublicMenuItem[];
}

export interface PublicMegaMenuView {
  /** Null: no bar on this page. */
  readonly menu: PublicMegaMenu | null;
  /**
   * False when every page (but checkout) shows the same menu now, so the site need not ask again
   * for the next page.
   */
  readonly variesByPage: boolean;
}

export type PublicMegaMenuFailure =
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  /** The page's menu cannot be told now; the site draws no bar rather than a wrong one. */
  | { readonly code: 'access.unavailable' };

type Tree = ReadonlyMap<string, SiteCategory>;

/** What one process remembers between requests, held by the use case. */
export class PublicMenuMemory {
  readonly menus: BriefMemory<PublicMegaMenu | null>;
  readonly trees: BriefMemory<Tree | null>;
  readonly languages: BriefMemory<readonly string[] | null>;

  constructor(clock: Clock) {
    this.menus = new BriefMemory(clock, MENU_MEMORY_MS, MENUS_KEPT);
    this.trees = new BriefMemory(clock, MENU_MEMORY_MS, TREES_KEPT);
    this.languages = new BriefMemory(clock, MENU_MEMORY_MS, TREES_KEPT);
  }
}

const NO_MENU: PublicMegaMenuView = { menu: null, variesByPage: false };
const OTHER: MenuPage = { kind: 'other' };

const keyOf = (market: MarketContext, ...parts: readonly (string | number)[]): string =>
  [market.marketId, market.tenantId, ...parts].join('|');

const unavailable = (error: unknown, context: CallContext) => {
  logger.error({
    msg: 'storefront.public-mega-menu.failed',
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

/** The category and its parents, nearest first; empty for one that is not on the site. */
function chainOf(tree: Tree, id: string | null): string[] {
  const chain: string[] = [];
  for (
    let row = id === null ? undefined : tree.get(id);
    row !== undefined && !chain.includes(row.id);
    row = row.parentId === null ? undefined : tree.get(row.parentId)
  ) {
    chain.push(row.id);
  }
  return chain;
}

/** The live landing page at a slug, in the unit of the caller. */
async function landingPageAt(
  deps: PublicMegaMenuDependencies,
  market: MarketContext,
  slug: string,
): Promise<MenuPage> {
  const row = await deps.pages.findBySlug(market, slug);
  if (row === null) return OTHER;
  const [page] = await landingPageSummaries(deps, market, [row.id]);
  return page?.status === 'published' ? { kind: 'landing-page', id: row.id } : OTHER;
}

/**
 * The page at a place named by another module's record; null when its owner cannot answer. A
 * record buyers cannot open is `other`, like an unknown one, so the answer never tells them apart.
 */
async function pageAt(
  deps: PublicMegaMenuDependencies,
  memory: PublicMenuMemory,
  context: CallContext,
  place: Exclude<SitePlace, { kind: 'page' | 'landing-page' }>,
): Promise<MenuPage | null> {
  const { siteTargets } = deps;
  if (place.kind === 'seller' || place.kind === 'brand') {
    const found = await (place.kind === 'seller'
      ? siteTargets.sellerOfSlug(context, place.slug)
      : siteTargets.brandOfSlug(context, place.slug));
    if (found === null) return null;
    return found.id === null ? OTHER : { kind: place.kind, id: found.id };
  }
  const tree = await memory.trees.read(keyOf(context.market), async () => {
    const rows = await siteTargets.categories(context, null);
    const value = rows === null ? null : new Map(rows.map((row) => [row.id, row]));
    return { value, keep: value !== null };
  });
  if (tree === null) return null;
  if (place.kind === 'product') {
    const products = await siteTargets.products(context, [place.id], null);
    if (products === null) return null;
    const product = products.get(place.id);
    return product === undefined
      ? OTHER
      : { kind: 'product', categoryIds: chainOf(tree, product.categoryId) };
  }
  const row = [...tree.values()].find((entry) => entry.slug === place.slug);
  return row === undefined ? OTHER : { kind: 'category', categoryIds: chainOf(tree, row.id) };
}

/**
 * The asked language when buyers can read the site in it, else null: the default. So made-up codes
 * neither fill the memory nor ask for translations.
 */
async function languageOf(
  deps: PublicMegaMenuDependencies,
  memory: PublicMenuMemory,
  context: CallContext,
  asked: unknown,
): Promise<string | null> {
  if (typeof asked !== 'string' || !LANGUAGE.test(asked)) return null;
  const languages = await memory.languages.read(keyOf(context.market), async () => {
    const value = await deps.siteTargets.languages(context);
    return { value, keep: value !== null };
  });
  return languages?.includes(asked) === true ? asked : null;
}

/** Draws one published version; null when no published version can be read. */
async function drawMenu(
  deps: PublicMegaMenuDependencies,
  context: CallContext,
  id: Id<'StorefrontMegaMenu'>,
  version: number,
  language: string | null,
): Promise<{ readonly value: PublicMegaMenu | null; readonly keep: boolean }> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      let record = await deps.menus.findVersion(market, id, version);
      if (record === null || record.document === null) {
        logger.error({
          msg: 'storefront.mega-menu.unreadable-version',
          menuId: id,
          version,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        const earlier = await deps.menus.published(market, id, LOOK_BACK);
        record = earlier.find((entry) => entry.document !== null) ?? null;
      }
      const document = record?.document ?? null;
      if (record === null || document === null) return ok(null);
      const targets = menuTargets(document).map((entry) => entry.target);
      const refs = [...new Set(menuImages(document).map((image) => image.ref))];
      return ok({
        version: record.version,
        document,
        targets,
        pages: await targetPageFacts(deps, market, targets),
        images: refs.length === 0 ? null : await deps.slideImages.existing(market, refs),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('storefront.mega-menu-read-refused');
  if (read.value === null) return { value: null, keep: false };
  const { document, targets, images } = read.value;
  const [pages, catalog, translated] = await Promise.all([
    withOpenPages(deps, context, read.value.pages),
    siteCatalogFacts(deps, context, targets, language),
    language === null ? null : deps.pageTranslations.texts(context, language, menuTextPrefix(id)),
  ]);
  const used = translated !== null && Object.keys(translated).length > 0;
  return {
    value: {
      id,
      version: read.value.version,
      language: used ? language : null,
      items: publicMenuOf(id, document, {
        facts: { ...pages, ...catalog },
        translated: used ? translated : null,
        libraryImage: (ref) =>
          images?.has(ref) === true ? slideImagePath(market.marketId, ref, 'desktop') : null,
      }),
    },
    keep: catalog.categories !== null && catalog.products !== null,
  };
}

/** The mega menu of the page at `path`, in `language` where translated. Rule `anonymous`. */
export async function viewPublicMegaMenu(
  deps: PublicMegaMenuDependencies,
  memory: PublicMenuMemory,
  context: CallContext,
  input: { readonly path?: unknown; readonly language?: unknown },
): Promise<Result<PublicMegaMenuView, PublicMegaMenuFailure>> {
  const fields: Problems = [];
  const place = sitePlaceOf(fields, 'path', input?.path);
  if (place === null) return err({ code: 'validation.failed', fields });
  const { market } = context;
  try {
    const first = await deps.unitOfWork.run(
      market,
      async () => {
        const settings = await deps.menuSettings.find(market);
        if (!settings.enabled) return ok(null);
        const variesByPage = (await deps.menuSettings.assignmentCounts(market)).size > 0;
        return ok({
          defaultMenuId: settings.defaultMenuId,
          variesByPage,
          landing:
            variesByPage && place.kind === 'landing-page'
              ? await landingPageAt(deps, market, place.slug)
              : OTHER,
        });
      },
      { readOnly: true },
    );
    if (!first.ok) return err({ code: 'access.unavailable' });
    if (first.value === null) return ok(NO_MENU);
    const { defaultMenuId, variesByPage, landing } = first.value;
    if (place.kind === 'page' && place.page.kind === 'checkout') {
      return ok({ menu: null, variesByPage: true });
    }
    // Without any choice for a page, every page follows the default: no owner is asked.
    const page = !variesByPage
      ? OTHER
      : place.kind === 'page'
        ? place.page
        : place.kind === 'landing-page'
          ? landing
          : await pageAt(deps, memory, context, place);
    if (page === null) return err({ code: 'access.unavailable' });

    const chosen = await deps.unitOfWork.run(
      market,
      async () => {
        const targets = menuPageTargets(page);
        const rows =
          variesByPage && targets.length > 0
            ? await deps.menuSettings.assignments(market, { targets })
            : [];
        const parsed = parseId<'StorefrontMegaMenu'>(menuOfPage(page, defaultMenuId, rows) ?? '');
        const menu = parsed.ok ? await deps.menus.find(market, parsed.value) : null;
        return ok(
          menu === null || menu.publishedVersion === null
            ? null
            : { id: menu.id, version: menu.publishedVersion },
        );
      },
      { readOnly: true },
    );
    if (!chosen.ok) return err({ code: 'access.unavailable' });
    if (chosen.value === null) return ok({ menu: null, variesByPage });
    const { id, version } = chosen.value;
    const language = await languageOf(deps, memory, context, input.language);
    const menu = await memory.menus.read(keyOf(market, id, version, language ?? ''), () =>
      drawMenu(deps, context, id, version, language),
    );
    return ok({ menu: menu === null || menu.items.length === 0 ? null : menu, variesByPage });
  } catch (error) {
    return unavailable(error, context);
  }
}

export type MegaMenuTextsOutcome =
  | { readonly code: 'storefront.mega-menu-texts-synced'; readonly texts: number }
  /** Nothing published, or it cannot be read: the texts stay as they are. */
  | { readonly code: 'storefront.mega-menu-texts-skipped' };

export type MegaMenuTextsFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.mega-menu-translation-refused' };

/**
 * The handler `storefront.sync-mega-menu-texts`: reads the menu as it is now (not as the event saw
 * it, so a late or repeated delivery converges on what buyers read) and makes its published texts
 * the texts under `page.m-<menu id>.`; none once it is archived. Rule `system`.
 */
export async function syncMegaMenuTexts(
  deps: PublicMegaMenuDependencies,
  context: CallContext,
  input: { readonly menuId: unknown },
): Promise<Result<MegaMenuTextsOutcome, MegaMenuTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const parsed =
    typeof input?.menuId === 'string' ? parseId<'StorefrontMegaMenu'>(input.menuId) : null;
  if (parsed === null || !parsed.ok) {
    return ok({ code: 'storefront.mega-menu-texts-skipped' });
  }
  const id = parsed.value;
  const read = await deps.unitOfWork.run<MenuDocument | 'archived' | null, never>(
    market,
    async () => {
      const menu = await deps.menus.find(market, id);
      if (menu === null) return ok('archived');
      if (menu.publishedVersion === null) return ok(null);
      return ok(
        (await deps.menus.findVersion(market, id, menu.publishedVersion))?.document ?? null,
      );
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return ok({ code: 'storefront.mega-menu-texts-skipped' });
  const texts = read.value === 'archived' ? [] : menuTextsOf(id, read.value);
  const answer = await deps.pageTranslations.sync(context, menuTextPrefix(id), texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.mega-menu-translation-refused',
      outcome: answer.code,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.mega-menu-translation-refused' });
  }
  return ok({ code: 'storefront.mega-menu-texts-synced', texts: texts.length });
}
