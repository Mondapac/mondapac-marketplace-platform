import { Logger } from '@nestjs/common';
import { parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import { MAX_SLIDERS_PER_PAGE, type ServedSlot } from '../../domain/placements';
import {
  publicSliderOf,
  type PublicSlider,
  type SliderSiteFacts,
} from '../../domain/slider-public';
import type { SliderTarget } from '../../domain/slider-targets';
import type { SiteOfferAnswer } from '../../domain/slider-offers';
import { sliderTextPrefix } from '../../domain/slider-texts';
import {
  sliderHasPlaceLimits,
  slideOfferKey,
  sliderOffers,
  sliderPictures,
  sliderTargets,
  type SlideOfferRef,
  type SliderDocument,
} from '../../domain/sliders';
import { BriefMemory } from '../brief-memory';
import { withPicturePaths, type LibraryPictures } from '../module-images';
import { sliderVersionKey, type SliderRecord } from '../ports/slider.store';
import { libraryImageOf } from '../slide-images/slide-image';
import type { StorefrontDependencies } from '../storefront-dependencies';
import { siteCatalogFacts, targetPageFacts } from '../target-facts';
import { withOpenPages } from '../plan-pages';

// The sliders of a served page, inside the page's own answer (slider design v5, PR 1.2), so the
// buyer site draws the hero from its one page read. Two steps: `readPageSliders` in the page's
// read unit, then `drawPageSliders` after it, since the owners of the links (catalog, sellers) are
// asked outside any unit. All links of a page's sliders are asked together.
//
// The slider rows, the switches and the clock are read on every request, so a pause, a slide
// turned off and a start or end time act at once. What catalog and sellers answered is kept in
// the process for a few seconds: a target that goes away leaves the slider within 60 seconds.

const logger = new Logger('StorefrontPageSliders');

/** How long the owners' answers about a page's links are reused. */
export const SLIDER_FACTS_MS = 15_000;
/** Pages with a slider x languages of the Markets this process serves. */
const FACTS_KEPT = 300;

type Deps = Pick<
  StorefrontDependencies,
  | 'sliders'
  | 'pages'
  | 'clock'
  | 'slideImages'
  | 'siteTargets'
  | 'links'
  | 'brands'
  | 'siteOffers'
  | 'pageTranslations'
  | 'zones'
  | 'unitOfWork'
  | 'planPrograms'
>;
type OwnerFacts = Omit<SliderSiteFacts, 'publishedInfoPages' | 'liveLandingPages'>;
type OfferAnswers = ReadonlyMap<string, SiteOfferAnswer>;

/**
 * The category or store a page is drawn for, by its address (PR 3.1): the category page's
 * category, the store page's store. Empty: any other page.
 */
export interface SliderPlace {
  readonly categorySlug?: string;
  readonly sellerSlug?: string;
}

/** The place as the slides' limits read it; null: its owner did not answer (limited slides hide). */
interface PagePlace {
  readonly categoryPath: readonly string[];
  readonly sellerId: string | null;
}

const NO_PLACE: PagePlace = { categoryPath: [], sellerId: null };

/** What the owners of the links and of the offers answered for one page. */
interface PageFacts {
  readonly owners: OwnerFacts;
  readonly offers: OfferAnswers;
  readonly place: PagePlace;
}

/**
 * The owners' answers one process remembers between page reads, held by the use case. An offer's
 * window is compared with the clock on every draw (Mohammad, PR 1.5 suggestion a), so a kept answer
 * never shows an offer past its end; an offer whose owner did not answer is never kept.
 */
export class PageSliderMemory extends BriefMemory<PageFacts> {
  constructor(clock: Clock) {
    super(clock, SLIDER_FACTS_MS, FACTS_KEPT);
  }
}

/** One slider to draw: the version a buyer sees or, in a preview, a draft never published. */
interface SliderToDraw {
  readonly slider: SliderRecord;
  readonly version: number;
  readonly document: SliderDocument;
}

export interface PageSliders {
  readonly draw: readonly SliderToDraw[];
  /** The page's sliders that are not archived, in page order. */
  readonly placed: readonly SliderRecord[];
  readonly targets: readonly SliderTarget[];
  readonly off: ReadonlyMap<string, ReadonlySet<string>>;
  readonly pages: Pick<SliderSiteFacts, 'publishedInfoPages' | 'liveLandingPages'>;
  readonly pictures: LibraryPictures;
}

const NONE: PageSliders = {
  draw: [],
  placed: [],
  targets: [],
  off: new Map(),
  pages: { publishedInfoPages: new Set(), liveLandingPages: new Map() },
  pictures: new Map(),
};

/** The sliders of the served slots, in page order. */
function sliderIdsOf(slots: readonly ServedSlot[]): Id<'StorefrontSlider'>[] {
  const ids = new Set<Id<'StorefrontSlider'>>();
  for (const { module, config } of slots.flatMap((slot) => slot.modules)) {
    if (module !== 'slider' || typeof config.sliderId !== 'string') continue;
    const parsed = parseId<'StorefrontSlider'>(config.sliderId);
    if (parsed.ok) ids.add(parsed.value);
  }
  return [...ids].slice(0, MAX_SLIDERS_PER_PAGE);
}

/**
 * Reads the page's sliders, in the unit of the caller. `drafts`: also those never published.
 * `chosen`: this slider is drawn from this version, whatever buyers see of it, paused or not (the
 * Preview page of its editor).
 */
export async function readPageSliders(
  deps: Deps,
  context: CallContext,
  slots: readonly ServedSlot[],
  drafts = false,
  chosen: { readonly id: Id<'StorefrontSlider'>; readonly version: number } | null = null,
): Promise<PageSliders> {
  const { market } = context;
  const ids = sliderIdsOf(slots);
  if (ids.length === 0) return NONE;
  const placed = await deps.sliders.findMany(market, ids);
  const wanted = placed.flatMap((slider) => {
    if (slider.id === chosen?.id) return [{ slider, version: chosen.version }];
    if (slider.pausedAt !== null) return [];
    const version = slider.publishedVersion ?? (drafts ? slider.version : null);
    return version === null ? [] : [{ slider, version }];
  });
  if (wanted.length === 0) return { ...NONE, placed };
  const versions = await deps.sliders.versions(
    market,
    wanted.map(({ slider, version }) => ({ sliderId: slider.id, version })),
  );
  const draw = wanted.flatMap(({ slider, version }) => {
    const document = versions.get(sliderVersionKey({ sliderId: slider.id, version }))?.document;
    if (document != null) return [{ slider, version, document }];
    logger.error({
      msg: 'storefront.slider.unreadable-version',
      sliderId: slider.id,
      version,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return [];
  });
  const targets = draw.flatMap(({ document }) => sliderTargets(document));
  const images = [
    ...new Set(
      draw.flatMap(({ document }) =>
        sliderPictures(document).flatMap(({ ref }) => libraryImageOf(ref) ?? []),
      ),
    ),
  ];
  return {
    draw,
    placed,
    targets,
    off: await deps.sliders.slidesOff(
      market,
      draw.map(({ slider }) => slider.id),
    ),
    pages: await targetPageFacts(deps, market, targets),
    pictures: images.length === 0 ? new Map() : await deps.slideImages.existing(market, images),
  };
}

/** What catalog and sellers say of the links, with the addresses; a fault is null. */
async function ownerFacts(
  deps: Deps,
  context: CallContext,
  targets: readonly SliderTarget[],
  language: string | null,
): Promise<OwnerFacts> {
  const idsOf = (kind: 'seller' | 'brand') => [
    ...new Set(targets.flatMap((to) => (to.kind === kind ? [to.id] : []))),
  ];
  const sellers = idsOf('seller');
  const brands = idsOf('brand');
  const [catalog, sellerSlugs, brandSlugs] = await Promise.all([
    siteCatalogFacts(deps, context, targets, language),
    sellers.length > 0 ? deps.links.sellerSlugs(context, sellers) : new Map<string, string>(),
    brands.length > 0 ? deps.brands.liveBrands(context, brands) : new Map<string, string>(),
  ]);
  return { ...catalog, sellerSlugs, brandSlugs };
}

/** What the owners of these offers answer, outside any unit; a fault answers nothing (hidden). */
async function offerFacts(
  deps: Deps,
  context: CallContext,
  refs: readonly SlideOfferRef[],
): Promise<OfferAnswers> {
  if (refs.length === 0) return new Map();
  try {
    return await deps.siteOffers.describeMany(context, refs);
  } catch {
    return new Map();
  }
}

/**
 * Where the page is, asked of catalog (the category and every one above it) or sellers (the store),
 * outside any unit. A fault or an unknown address is no place: limited slides are left out.
 */
async function placeFacts(
  deps: Deps,
  context: CallContext,
  place: SliderPlace,
): Promise<PagePlace> {
  try {
    if (place.categorySlug !== undefined) {
      const tree = await deps.siteTargets.categories(context, null);
      if (tree === null) return NO_PLACE;
      const byId = new Map(tree.map((row) => [row.id, row]));
      const path: string[] = [];
      let at = tree.find((row) => row.slug === place.categorySlug);
      // A tree with a loop would never end: at most as many steps as rows.
      while (at !== undefined && path.length < tree.length) {
        path.push(at.id);
        at = at.parentId === null ? undefined : byId.get(at.parentId);
      }
      return { categoryPath: path, sellerId: null };
    }
    if (place.sellerSlug !== undefined) {
      const seller = await deps.siteTargets.sellerOfSlug(context, place.sellerSlug);
      return { categoryPath: [], sellerId: seller?.id ?? null };
    }
  } catch {
    return NO_PLACE;
  }
  return NO_PLACE;
}

/** Whether the owners must be asked: the other targets are pages of this module. */
const needsOwners = (targets: readonly SliderTarget[]) =>
  targets.some(({ kind }) => ['category', 'product', 'seller', 'brand'].includes(kind));

const NO_OWNERS: OwnerFacts = {
  categories: new Map(),
  products: new Map(),
  sellerSlugs: new Map(),
  brandSlugs: new Map(),
};

/**
 * The Reviewed translations of the drawn sliders' words (PR 4.2), one read for the page (at most 6
 * sliders, so within the languages module's 8 prefixes); null for no language or a fault: the
 * English shows. A draft drawn in a preview is never translated.
 */
async function translationsOf(
  deps: Deps,
  context: CallContext,
  read: PageSliders,
  language: string | null,
): Promise<Readonly<Record<string, string>> | null> {
  const prefixes = read.draw
    .filter(({ slider, version }) => slider.publishedVersion === version)
    .map(({ slider }) => sliderTextPrefix(slider.id));
  if (language === null || prefixes.length === 0) return null;
  try {
    return await deps.pageTranslations.textsOf(context, language, prefixes);
  } catch {
    return null;
  }
}

/**
 * The page's sliders as buyers see them now, in page order; one with nothing to show is left out.
 * `language`: the buyer's, for the slides' words (translated when Reviewed) and the pictures that
 * hold words. Outside any unit.
 */
export async function drawPageSliders(
  deps: Deps,
  context: CallContext,
  read: PageSliders,
  language: string | null,
  memory?: PageSliderMemory,
  place: SliderPlace = {},
): Promise<PublicSlider[]> {
  if (read.draw.length === 0) return [];
  // The place is asked only when a drawn slider has a slide limited to categories or stores.
  const limited =
    (place.categorySlug !== undefined || place.sellerSlug !== undefined) &&
    read.draw.some(({ document }) => sliderHasPlaceLimits(document));
  const refs = new Map<string, SlideOfferRef>();
  for (const { document } of read.draw) {
    for (const ref of sliderOffers(document)) refs.set(slideOfferKey(ref), ref);
  }
  const ask = async (): Promise<PageFacts> => {
    const [owners, offers, where] = await Promise.all([
      needsOwners(read.targets) ? ownerFacts(deps, context, read.targets, language) : NO_OWNERS,
      offerFacts(deps, context, [...refs.values()]),
      limited ? placeFacts(deps, context, place) : NO_PLACE,
    ]);
    return { owners, offers, place: where };
  };
  const translating = translationsOf(deps, context, read, language);
  const opening = withOpenPages(deps, context, read.pages);
  const { market } = context;
  const {
    owners,
    offers,
    place: where,
  } = !needsOwners(read.targets) && refs.size === 0 && !limited
    ? { owners: NO_OWNERS, offers: new Map() as OfferAnswers, place: NO_PLACE }
    : memory === undefined
      ? await ask()
      : await memory.read(
          [
            market.marketId,
            market.tenantId,
            language ?? '',
            // The page cache key holds the category or store (design section 10).
            limited ? `c:${place.categorySlug ?? ''}|s:${place.sellerSlug ?? ''}` : '',
            ...read.draw.map(({ slider, version }) => `${slider.id}:${version}`),
          ].join('|'),
          async () => {
            const value = await ask();
            const answered =
              Object.values(value.owners).every((answer) => answer !== null) &&
              [...refs.keys()].every((key) => {
                const answer = value.offers.get(key);
                return answer !== undefined && answer.status !== 'unavailable';
              }) &&
              // A place not found (or a fault) is asked again next time, never kept.
              (!limited || value.place.categoryPath.length > 0 || value.place.sellerId !== null);
            return { value, keep: answered };
          },
        );
  const translated = await translating;
  const pages = await opening;
  const now = deps.clock.now();
  return read.draw.flatMap(({ slider, version, document }) => {
    const shown = publicSliderOf(slider.id, document, {
      off: read.off.get(slider.id) ?? new Set(),
      facts: { ...pages, ...owners },
      language,
      translated: slider.publishedVersion === version ? translated : null,
      now,
      offers,
      zone: deps.zones?.zoneOf(market.marketId) ?? null,
      page: where,
    });
    return shown === null
      ? []
      : [withPicturePaths(shown, market.marketId, read.pictures) as PublicSlider];
  });
}
