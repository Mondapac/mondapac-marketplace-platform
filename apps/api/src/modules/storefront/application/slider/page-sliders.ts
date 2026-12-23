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
import { sliderTextPrefix } from '../../domain/slider-texts';
import { sliderPictures, sliderTargets, type SliderDocument } from '../../domain/sliders';
import { BriefMemory } from '../brief-memory';
import { withPicturePaths, type LibraryPictures } from '../module-images';
import { sliderVersionKey, type SliderRecord } from '../ports/slider.store';
import { libraryImageOf } from '../slide-images/slide-image';
import type { StorefrontDependencies } from '../storefront-dependencies';
import { siteCatalogFacts, targetPageFacts } from '../target-facts';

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
  | 'pageTranslations'
>;
type OwnerFacts = Omit<SliderSiteFacts, 'publishedInfoPages' | 'liveLandingPages'>;

/** The owners' answers one process remembers between page reads, held by the use case. */
export class PageSliderMemory extends BriefMemory<OwnerFacts> {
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

/** Reads the page's sliders, in the unit of the caller. `drafts`: also those never published. */
export async function readPageSliders(
  deps: Deps,
  context: CallContext,
  slots: readonly ServedSlot[],
  drafts = false,
): Promise<PageSliders> {
  const { market } = context;
  const ids = sliderIdsOf(slots);
  if (ids.length === 0) return NONE;
  const placed = await deps.sliders.findMany(market, ids);
  const wanted = placed.flatMap((slider) => {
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
): Promise<PublicSlider[]> {
  if (read.draw.length === 0) return [];
  const ask = () => ownerFacts(deps, context, read.targets, language);
  const translating = translationsOf(deps, context, read, language);
  const { market } = context;
  const owners = !needsOwners(read.targets)
    ? NO_OWNERS
    : memory === undefined
      ? await ask()
      : await memory.read(
          [
            market.marketId,
            market.tenantId,
            language ?? '',
            ...read.draw.map(({ slider, version }) => `${slider.id}:${version}`),
          ].join('|'),
          async () => {
            const value = await ask();
            return { value, keep: Object.values(value).every((answer) => answer !== null) };
          },
        );
  const translated = await translating;
  const now = deps.clock.now();
  return read.draw.flatMap(({ slider, version, document }) => {
    const shown = publicSliderOf(slider.id, document, {
      off: read.off.get(slider.id) ?? new Set(),
      facts: { ...read.pages, ...owners },
      language,
      translated: slider.publishedVersion === version ? translated : null,
      now,
    });
    return shown === null
      ? []
      : [withPicturePaths(shown, market.marketId, read.pictures) as PublicSlider];
  });
}
