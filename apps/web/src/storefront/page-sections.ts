import 'server-only';
import { getLocale } from 'next-intl/server';
import { cache } from 'react';
import { STOREFRONT_MODULES } from '@mondapac/ui/storefront-modules';
import { apiGet, type ApiRead } from './api.ts';
import { storefrontApiConfig } from './config.ts';
import { brandImages, photoUrls } from './photo-source.ts';
import { SHELF_READ, homeFrom, isObject, shelfPaths } from './home-source.ts';
import { keepInfoAnswer } from './info-page-source.ts';
import { categoriesPath } from './language-query.ts';
import { loadPageShowcases } from './page-showcases.ts';
import type { ShowcasePage } from './page-showcase-limits.ts';
import type { LayoutSection } from './page-layout.ts';
import type { HomeSection, ShowcaseView } from './types.ts';

// The modules of a page that is not the home page (page editor design v5, phase 0): banner,
// product shelf, showcase, text, questions, drawn in the order of each slot. The layout is
// `GET storefront/pages/<key>`. Showcases go through the page's own pipeline (./page-showcases.ts:
// the page's category and product, de-duplication, the limit); every other module is read and
// drawn the way the home page draws it (./home-source.ts). Never throws and never blocks the page:
// a failed read leaves the slot without the module it could not read.

/** The system pages whose slots are drawn here. `sellers` holds no showcase slot. */
export type SlotPage = ShowcasePage | 'sellers';

/** Shelf sources a page shows by itself and must not repeat above or below its own list. */
const SKIP_SHELVES: Readonly<Partial<Record<SlotPage, readonly string[]>>> = {
  // The Offers page is the list of specials.
  offers: ['specials'],
};

/** The slots a page's layout holds modules in, from the shared registry. */
export const moduleSlotsOf = (page: SlotPage): string[] =>
  (STOREFRONT_MODULES.pages[`system.${page}`]?.slots ?? []).map((slot) => slot.key);

/** The modules the layout holds in one slot. */
function slotModules(layout: unknown, slot: string): unknown[] {
  const modules: unknown[] = [];
  if (isObject(layout) && isObject(layout.page) && Array.isArray(layout.page.slots)) {
    for (const entry of layout.page.slots as unknown[]) {
      if (isObject(entry) && entry.key === slot && Array.isArray(entry.modules)) {
        modules.push(...(entry.modules as unknown[]));
      }
    }
  }
  return modules;
}

/** The layout body of one slot: the slot's modules, the showcases first that moved into it. */
export function slotBody(
  layout: unknown,
  slot: string,
  extra: readonly ShowcaseView[],
): ApiRead<unknown> {
  const modules = slotModules(layout, slot);
  const placed = new Set(
    modules.flatMap((m) =>
      isObject(m) &&
      m.module === 'showcase' &&
      isObject(m.config) &&
      typeof m.config.showcaseId === 'string'
        ? [m.config.showcaseId.toLowerCase()]
        : [],
    ),
  );
  // A related row the product page moved here from another slot has no module of its own here.
  const moved = extra
    .filter((view) => !placed.has(view.id))
    .map((view) => ({
      id: `moved-${view.id}`,
      module: 'showcase',
      config: { showcaseId: view.id },
    }));
  // The slot's own sections and columns travel with it, so the built content carries them.
  const stored =
    isObject(layout) && isObject(layout.page) && isObject(layout.page.layout)
      ? layout.page.layout[slot]
      : undefined;
  // The sliders of the whole page: the content built from this body draws only the placed ones.
  const sliders = isObject(layout) && isObject(layout.page) ? layout.page.sliders : undefined;
  return {
    kind: 'ok',
    body: {
      kind: 'page',
      page: {
        linked: null,
        ...(sliders === undefined ? {} : { sliders }),
        slots: [{ key: slot, modules: [...moved, ...modules] }],
        ...(stored === undefined ? {} : { layout: { [slot]: stored } }),
      },
    },
  };
}

/** What one slot of a page draws: its sections and, with a stored layout, the columns to put them in. */
export interface SlotContent {
  readonly sections: readonly HomeSection[];
  readonly layout: readonly LayoutSection[] | null;
}

async function readPageSections(
  page: SlotPage,
  categorySlug: string | undefined,
  language: string,
  productId: string | undefined,
  soldOut: boolean,
  sellerSlug: string | undefined,
): Promise<Readonly<Record<string, SlotContent>>> {
  try {
    // The category or store the page shows: the API leaves out the slides limited to other ones
    // (slider PR 3.1).
    const place =
      page === 'category' && categorySlug !== undefined
        ? `?category=${encodeURIComponent(categorySlug)}`
        : page === 'seller' && sellerSlug !== undefined
          ? `?seller=${encodeURIComponent(sellerSlug)}`
          : '';
    const layout = await apiGet<unknown>(`storefront/pages/${page}${place}`, {
      share: keepInfoAnswer,
    });
    if (layout.kind !== 'ok') return {};
    const showcases =
      page === 'sellers'
        ? {}
        : await loadPageShowcases(page, {
            ...(categorySlug === undefined ? {} : { categorySlug }),
            ...(productId === undefined ? {} : { productId }),
            ...(soldOut ? { soldOut } : {}),
          });
    // A slot is built when its layout holds a module or a related row moved into it (product
    // page). A page with neither reads nothing more (no tree, no photos).
    const filled = moduleSlotsOf(page).filter(
      (slot) =>
        slot !== 'after-details' &&
        (slotModules(layout.body, slot).length > 0 || (showcases[slot]?.length ?? 0) > 0),
    );
    if (filled.length === 0) return {};
    const tree = await apiGet<unknown>(categoriesPath(language), { share: keepInfoAnswer });
    const [photo, brands] = await Promise.all([photoUrls(), brandImages()]);
    const media = storefrontApiConfig()?.imageOrigin ?? null;
    const built = await Promise.all(
      filled.map(async (slot) => {
        const views = showcases[slot] ?? [];
        const body = slotBody(layout.body, slot, views);
        const paths = shelfPaths(body, tree);
        const answers = await Promise.all(paths.map((path) => apiGet<unknown>(path, SHELF_READ)));
        const content = homeFrom(
          {
            page: body,
            tree,
            shelves: new Map(paths.map((path, i) => [path, answers[i]!])),
            views,
          },
          photo,
          media,
          brands,
          {
            firstBannerIsHero: false,
            opensPage: slot === 'top',
            trackBlocks: true,
            skipShelfKinds: SKIP_SHELVES[page] ?? [],
            ...(page === 'search' && slot === 'no-results'
              ? { bestsellersTitle: 'Popular right now' }
              : {}),
          },
        );
        return [slot, { sections: content.sections, layout: content.layout ?? null }] as const;
      }),
    );
    const out: Record<string, SlotContent> = {};
    for (const [slot, content] of built) if (content.sections.length > 0) out[slot] = content;
    return out;
  } catch {
    return {};
  }
}

const readOnce = cache(readPageSections);

/**
 * The content of each module slot of a system page, ready to draw. One request reads them once
 * even when a page asks for several slots.
 */
export const loadPageSlots = async (
  page: SlotPage,
  options: {
    readonly categorySlug?: string;
    readonly productId?: string;
    readonly soldOut?: boolean;
    /** The store page's own store (its sliders' store-limited slides). */
    readonly sellerSlug?: string;
  } = {},
): Promise<Readonly<Record<string, SlotContent>>> =>
  readOnce(
    page,
    options.categorySlug,
    await getLocale(),
    options.productId,
    options.soldOut === true,
    options.sellerSlug,
  );
