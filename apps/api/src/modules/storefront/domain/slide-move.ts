import { Temporal } from '@mondapac/shared-kernel';
import type { Problems } from './fields';
import { POSITIONS } from './slide-positions';
import type { SlideContent, SlideKind, SlideLink, StoredSlideState } from './slides';
import {
  CENTRE,
  EMPTY_SLIDER,
  parseSlider,
  SHOW_EVERYWHERE,
  SLIDER_LIMITS,
  type SliderDocument,
  type SliderSlide,
} from './sliders';
import type { SliderTarget } from './slider-targets';

// Today's slides move into sliders (slider design v5, section 11; PR 1.4). One slider per position
// of the old library: `home.hero` becomes "Home top", the first module of the home page's Top; the
// other positions were never drawn on the site, so their sliders are made but placed nowhere and
// nothing new appears. Pure: the use case reads the old rows and writes what this answers.
//
// - A slide keeps its id (a version 7 UUID already), its order, its dates and its state: approved
//   is on, paused is switched off, a draft that was never approved is only in the slider's draft,
//   and a waiting edit of an approved slide is in the draft too. Ended and archived slides stay
//   behind in the old tables.
// - Order: pinned first, then the sort order, the start and the id: the order `showNow` gave, so
//   any set of slides live at one moment comes out as before.
// - A prepared search is a site page; `express` and `certified` are pages that are not live yet,
//   so such a slide is switched off (a slider cannot be published while one is on).
// - The first banner of the home page stood in for the slider while no slide was live: it becomes
//   the slider's fallback slide (shown only while no other one is) and the banner is switched off.

/** The positions of the old library, each with the name of the slider it becomes. */
export const MOVED_SLIDER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'home.hero': 'Home top',
  'home.mid': 'Home middle (from Slides)',
  'category.top': 'Category top (from Slides)',
  'product.below-details': 'Product page (from Slides)',
  'cart.below-lines': 'Cart (from Slides)',
  'landing.top': 'Landing page top (from Slides)',
});

export const HOME_POSITION = 'home.hero';

/** One version of an old slide, as the move reads it. */
export interface MovingVersion {
  readonly content: SlideContent;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly pinned: boolean;
  readonly sponsored: boolean;
  /** Its placements: the position, the sort order of the version and autoplay. */
  readonly placements: readonly {
    readonly position: string;
    readonly sortOrder: number;
    readonly autoplay: boolean;
  }[];
}

/** One old slide that is not archived. */
export interface MovingSlide {
  readonly id: string;
  readonly kind: SlideKind;
  readonly state: Exclude<StoredSlideState, 'archived'>;
  /** The approved version (approved or paused); null for a slide never approved. */
  readonly live: MovingVersion | null;
  /** The version being edited when it is not the live one; null when none. */
  readonly draft: MovingVersion | null;
  /** The sort order buyers see now by position (the projection, after any reorder). */
  readonly sortOrders: ReadonlyMap<string, number>;
}

/** The first banner of the home page, already turned into a slide's parts by the use case. */
export interface MovingBanner {
  /** A version 7 UUID made from the Market and the banner's placement id. */
  readonly slideId: string;
  readonly title: unknown;
  readonly subtitle: unknown;
  readonly ctaLabel: unknown;
  readonly image: unknown;
  readonly textPlacement: unknown;
  readonly textAlign: unknown;
  /** The banner's address as a target; null when it is not one a slide may have. */
  readonly target: SliderTarget | null;
}

/** What one position becomes. */
export interface MovedSlider {
  readonly position: string;
  readonly name: string;
  /** What buyers would see; null when no slide was approved or paused. */
  readonly published: SliderDocument | null;
  /** The working copy, when it differs from the published one. */
  readonly draft: SliderDocument | null;
  /** The slides of the published version that are switched off. */
  readonly off: readonly string[];
  /** Slides left behind: past the 30 a slider holds, or whose words a slider refuses. */
  readonly skipped: number;
}

const PREPARED_PAGES: Readonly<Record<string, string>> = Object.freeze({
  specials: 'offers',
  express: 'express',
  certified: 'certified',
});

/** Site pages a prepared search goes to that buyers cannot open yet. */
const PAGES_NOT_LIVE: ReadonlySet<string> = new Set(['express', 'certified']);

/** An old link as a slider target; null when it has none or names an unknown search. */
export function targetOfLink(link: SlideLink | null): SliderTarget | null {
  if (link === null) return null;
  switch (link.type) {
    case 'category':
    case 'product':
    case 'seller':
      return { kind: link.type, id: link.id };
    case 'page':
      return { kind: 'landing-page', id: link.id };
    case 'search': {
      const key = PREPARED_PAGES[link.id];
      return key === undefined ? null : { kind: 'site-page', key };
    }
  }
}

const pageNotLive = (target: SliderTarget | null): boolean =>
  target !== null && target.kind === 'site-page' && PAGES_NOT_LIVE.has(target.key);

/** An old slide's version as a slide of a slider. */
export function slideOfVersion(id: string, version: MovingVersion): SliderSlide {
  const content = version.content;
  const target = targetOfLink(content.link);
  const picture =
    content.image === null
      ? null
      : {
          ref: content.image.ref,
          alt: content.image.decorative ? null : content.image.alt,
          // Its phone picture, if it had one, is the tall size of the same upload: still drawn.
          focus: CENTRE,
          phone: null,
          languages: [],
        };
  return {
    id,
    // Today's slide draws its text over its picture, or on a plain colour without one.
    style: picture === null ? 'beside' : 'over',
    textSide: content.textPosition,
    background: content.textTone === 'light' ? 'dark' : 'soft',
    picture,
    label: null,
    headline: content.title,
    text: content.body,
    // A button needs a target: today's slide without a link showed no button either.
    buttonLabel: target === null ? null : content.ctaLabel,
    target,
    when: {
      kind: 'dates',
      startsAt: version.startsAt.toString(),
      endsAt: version.endsAt.toString(),
    },
    show: SHOW_EVERYWHERE,
    sponsored: version.sponsored,
  };
}

const textOrNull = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== ''
    ? Array.from(value.trim()).slice(0, max).join('')
    : null;

/**
 * The home page's first banner as the fallback slide; null without a title. Texts are cut to the
 * slide's limits, as the site cut them when the banner stood in for the slider.
 */
export function slideOfBanner(banner: MovingBanner): SliderSlide | null {
  const headline = textOrNull(banner.title, SLIDER_LIMITS.headline);
  if (headline === null) return null;
  const image =
    typeof banner.image === 'object' && banner.image !== null
      ? (banner.image as { readonly ref?: unknown; readonly alt?: unknown })
      : null;
  const picture =
    image !== null && typeof image.ref === 'string'
      ? {
          ref: image.ref,
          alt: textOrNull(image.alt, SLIDER_LIMITS.alt),
          focus: CENTRE,
          phone: null,
          languages: [],
        }
      : null;
  const buttonLabel =
    banner.target === null ? null : textOrNull(banner.ctaLabel, SLIDER_LIMITS.buttonLabel);
  return {
    id: banner.slideId,
    style: picture === null ? 'beside' : banner.textPlacement === 'beside' ? 'beside' : 'over',
    textSide: banner.textAlign === 'center' ? 'center' : 'start',
    background: 'soft',
    picture,
    label: null,
    headline,
    text: textOrNull(banner.subtitle, SLIDER_LIMITS.text),
    buttonLabel,
    target: banner.target,
    when: { kind: 'always' },
    show: SHOW_EVERYWHERE,
    sponsored: false,
  };
}

/** A slide the slider document accepts as it is; a slide it refuses is left behind. */
function accepted(slide: SliderSlide): boolean {
  const problems: Problems = [];
  return parseSlider(problems, 'document', { ...EMPTY_SLIDER, slides: [slide] }) !== null;
}

interface Ordered {
  readonly slide: SliderSlide;
  readonly pinned: boolean;
  readonly sortOrder: number;
  readonly startsAt: Temporal.Instant;
  readonly off: boolean;
  readonly inPublished: boolean;
  readonly autoplay: boolean;
}

const byShownOrder = (a: Ordered, b: Ordered): number =>
  Number(b.pinned) - Number(a.pinned) ||
  a.sortOrder - b.sortOrder ||
  Temporal.Instant.compare(a.startsAt, b.startsAt) ||
  (a.slide.id < b.slide.id ? -1 : a.slide.id > b.slide.id ? 1 : 0);

const hasEnded = (version: MovingVersion, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(version.endsAt, now) <= 0;

const placedAt = (version: MovingVersion, position: string) =>
  version.placements.find((placement) => placement.position === position) ?? null;

/** The published and draft entries of one slide at one position; none when it is not there. */
function entriesOf(
  slide: MovingSlide,
  position: string,
  now: Temporal.Instant,
): { readonly published: Ordered | null; readonly draft: Ordered | null } {
  const entry = (version: MovingVersion, inPublished: boolean): Ordered | null => {
    const placement = placedAt(version, position);
    if (placement === null || hasEnded(version, now)) return null;
    const moved = slideOfVersion(slide.id, version);
    return {
      slide: moved,
      pinned: version.pinned,
      sortOrder: slide.sortOrders.get(position) ?? placement.sortOrder,
      startsAt: version.startsAt,
      off: slide.state === 'paused' || pageNotLive(moved.target),
      inPublished,
      autoplay: placement.autoplay,
    };
  };
  const published = slide.live === null ? null : entry(slide.live, true);
  const draft = slide.draft === null ? published : entry(slide.draft, false);
  return { published, draft };
}

const documentOf = (entries: readonly Ordered[], fallback: SliderSlide | null): SliderDocument => ({
  ...EMPTY_SLIDER,
  display: {
    ...EMPTY_SLIDER.display,
    // Today's slider moved by itself only where a placement asked for it.
    autoplay: entries.some((entry) => entry.autoplay) ? 'desktop' : 'off',
  },
  fallbackSlideId: fallback?.id ?? null,
  slides: [...entries.map((entry) => entry.slide), ...(fallback === null ? [] : [fallback])],
});

const sameDocument = (a: SliderDocument, b: SliderDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The sliders the old library becomes, one per position that holds a slide (and Home top when
 * the home page has a banner to keep). At most 30 slides each, the fallback included: the first
 * in the shown order are kept.
 */
export function moveSlides(
  slides: readonly MovingSlide[],
  banner: MovingBanner | null,
  now: Temporal.Instant,
): MovedSlider[] {
  const fallback = banner === null ? null : slideOfBanner(banner);
  const usableFallback = fallback !== null && accepted(fallback) ? fallback : null;
  const moved: MovedSlider[] = [];
  for (const position of POSITIONS.map((definition) => definition.key)) {
    const home = position === HOME_POSITION;
    const room = SLIDER_LIMITS.slides - (home && usableFallback !== null ? 1 : 0);
    let skipped = 0;
    const published: Ordered[] = [];
    const draft: Ordered[] = [];
    for (const slide of slides) {
      const entries = entriesOf(slide, position, now);
      for (const [list, entry] of [
        [published, entries.published],
        [draft, entries.draft],
      ] as const) {
        if (entry === null) continue;
        if (accepted(entry.slide)) list.push(entry);
        else if (list === draft) skipped += 1;
      }
    }
    published.sort(byShownOrder);
    draft.sort(byShownOrder);
    skipped += Math.max(0, draft.length - room, published.length - room);
    const keptDraft = draft.slice(0, room);
    const keptPublished = published.slice(0, room);
    const homeFallback = home ? usableFallback : null;
    if (keptDraft.length === 0 && keptPublished.length === 0 && homeFallback === null) continue;
    const publishedDocument =
      keptPublished.length > 0 || homeFallback !== null
        ? documentOf(keptPublished, homeFallback)
        : null;
    const draftDocument = documentOf(keptDraft, homeFallback);
    moved.push({
      position,
      name: MOVED_SLIDER_NAMES[position] ?? position,
      published: publishedDocument,
      draft:
        publishedDocument !== null && sameDocument(publishedDocument, draftDocument)
          ? null
          : draftDocument,
      off: keptPublished.filter((entry) => entry.off).map((entry) => entry.slide.id),
      skipped,
    });
  }
  return moved;
}
