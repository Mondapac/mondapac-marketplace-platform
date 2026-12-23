import type { Money, Temporal } from '@mondapac/shared-kernel';
import { siteLinkOf, type SiteLinkFacts } from './site-links';
import { offerStatesAt, type SiteOfferAnswer, type SiteOfferLine } from './slider-offers';
import { sliderLinkStatus, type SliderLinkStatus, type SliderTarget } from './slider-targets';
import { sliderTitleIn, slideWordsIn } from './slider-texts';
import {
  slideOfferKey,
  slidesForPage,
  slideStatuses,
  type PictureFocus,
  type SlideDevice,
  type SlidePicture,
  type SliderDisplay,
  type SliderDocument,
  type SliderSlide,
} from './sliders';

// What a buyer gets of a slider (slider design v5, PR 1.2): only the slides shown now, in order,
// each with its final address and its picture for the buyer's language. No target, no dates and no
// hidden slide ever leaves the server. Pure.

/** The facts of one public read: what `sliderLinkStatus` asks, with the addresses. */
export interface SliderSiteFacts extends SiteLinkFacts {
  /** Store addresses of the asked sellers that may sell now, by id; null when unanswered. */
  readonly sellerSlugs: ReadonlyMap<string, string> | null;
  /** Page addresses of the asked brands that are active and have a live product, by id. */
  readonly brandSlugs: ReadonlyMap<string, string> | null;
}

/** Money on the wire: minor units as a string (no bigint in JSON). */
export interface WireMoney {
  readonly amount: string;
  readonly currency: string;
}

/**
 * The offer line of a slide, written by the site from these facts (PR 1.5): never typed by an admin.
 * `price`: the lowest special of the product ("From" when several units are priced), the was price
 * only by the was-price rule. `reward`: a platform offer, with every condition a buyer must be told.
 * `endsAt`: an ISO instant or null; `timeZone`: the Market's, to write it in.
 */
export type WireOfferLine =
  | {
      readonly kind: 'price';
      readonly price: WireMoney;
      readonly was: WireMoney | null;
      readonly from: boolean;
      readonly taxInclusive: boolean;
    }
  | {
      readonly kind: 'reward';
      readonly reward:
        | { readonly kind: 'percent'; readonly bps: number }
        | { readonly kind: 'fixed'; readonly amount: WireMoney };
      readonly cap: WireMoney | null;
      readonly minSpend: WireMoney | null;
      readonly audience: 'everyone' | 'first-order' | 'returning';
      readonly returningMinDays: number | null;
      readonly oncePerCustomer: boolean;
      readonly limitedAreas: boolean;
      readonly limitedItems: boolean;
    };
export type PublicSlideOffer = WireOfferLine & {
  readonly endsAt: string | null;
  readonly timeZone: string;
};

export interface PublicSlide extends Pick<
  SliderSlide,
  | 'id'
  | 'style'
  | 'textSide'
  | 'background'
  | 'label'
  | 'headline'
  | 'text'
  | 'buttonLabel'
  | 'sponsored'
> {
  /**
   * A ready-made picture (its key) or a library one; `alt` is empty for decoration. `focus` is what
   * stays in view; `phone` is the picture a phone shows instead (PR 2.2), with the same `alt`.
   */
  readonly image: PublicSlideImage | null;
  /** A path of this site; null: the slide opens nothing. */
  readonly href: string | null;
  /** The offer line to draw; null when the slide follows no offer or does not show its line. */
  readonly offer: PublicSlideOffer | null;
  /** Which screens draw it (PR 3.1): the site's stylesheet hides it on the others. */
  readonly device: SlideDevice;
}

export interface PublicSlideImage {
  readonly ref: string;
  readonly alt: string;
  readonly focus: PictureFocus;
  readonly phone: {
    readonly ref: string;
    readonly alt: string;
    readonly focus: PictureFocus;
  } | null;
}

export interface PublicSlider {
  readonly id: string;
  readonly view: SliderDocument['view'];
  /** How it is shown; the See all target never leaves the server, only its address in `heading`. */
  readonly display: Omit<SliderDisplay, 'title' | 'seeAll'>;
  /**
   * Peek and Cards: the section's title and where See all leads (null: no link, also when its
   * target does not open now). Null for a Hero slider and when there is neither.
   */
  readonly heading: { readonly title: string | null; readonly href: string | null } | null;
  /** Never empty. */
  readonly slides: readonly PublicSlide[];
}

const statusFactsOf = (facts: SliderSiteFacts) => ({
  ...facts,
  sellers: facts.sellerSlugs === null ? null : new Set(facts.sellerSlugs.keys()),
  brands: facts.brandSlugs === null ? null : new Set(facts.brandSlugs.keys()),
});

/** Where a live target leads. */
function hrefOf(target: SliderTarget, facts: SliderSiteFacts): string | null {
  switch (target.kind) {
    case 'seller': {
      const slug = facts.sellerSlugs?.get(target.id);
      return slug === undefined ? null : `/s/${slug}`;
    }
    case 'brand': {
      const slug = facts.brandSlugs?.get(target.id);
      return slug === undefined ? null : `/brands/${slug}`;
    }
    default:
      return siteLinkOf(target, facts)?.href ?? null;
  }
}

const wire = (money: Money): WireMoney => ({
  amount: money.amount.toString(),
  currency: money.currency,
});
const wireOrNull = (money: Money | null): WireMoney | null => (money === null ? null : wire(money));

/** The line of a live offer slide, or null when it shows none. */
function offerLineOf(
  slide: SliderSlide,
  offers: ReadonlyMap<string, SiteOfferAnswer>,
): PublicSlideOffer | null {
  const { when } = slide;
  if (when.kind !== 'offer' || !when.showLine) return null;
  const answer = offers.get(slideOfferKey(when.offer));
  if (answer?.status !== 'found' || answer.offer.line === null) return null;
  const { offer } = answer;
  const { line } = offer;
  if (line === null) return null;
  const shared = { endsAt: offer.endsAt?.toString() ?? null, timeZone: offer.timeZone };
  return { ...wireOfferLine(line), ...shared };
}

/** An offer line with its amounts as decimal strings, as a JSON answer carries them. */
export function wireOfferLine(line: SiteOfferLine): WireOfferLine {
  if (line.kind === 'price') {
    return {
      kind: 'price',
      price: wire(line.price),
      was: wireOrNull(line.was),
      from: line.from,
      taxInclusive: line.taxInclusive,
    };
  }
  return {
    kind: 'reward',
    reward:
      line.reward.kind === 'percent'
        ? { kind: 'percent', bps: line.reward.bps }
        : { kind: 'fixed', amount: wire(line.reward.amount) },
    cap: wireOrNull(line.cap),
    minSpend: wireOrNull(line.minSpend),
    audience: line.audience,
    returningMinDays: line.returningMinDays,
    oncePerCustomer: line.oncePerCustomer,
    limitedAreas: line.limitedAreas,
    limitedItems: line.limitedItems,
  };
}

/**
 * The picture for the buyer's language. A picture of another language has its own words, so the
 * phone picture (in the main language) is not given with it; it keeps the main focus, as its
 * layout is the same. The slide's own picture takes its description in the buyer's language
 * (`ownAlt`, PR 4.2).
 */
function pictureFor(
  picture: SlidePicture,
  language: string | null,
  ownAlt: string | null,
): PublicSlideImage {
  const own = picture.languages.find((entry) => entry.language === language);
  const alt = own === undefined ? (ownAlt ?? '') : (own.alt ?? '');
  const phone = own === undefined ? picture.phone : null;
  return {
    ref: (own ?? picture).ref,
    alt,
    focus: picture.focus,
    phone: phone === null ? null : { ref: phone.ref, alt, focus: phone.focus },
  };
}

/** The slider as buyers see it at `now`, or null when it has nothing to show. */
export function publicSliderOf(
  id: string,
  stored: SliderDocument,
  state: {
    readonly off: ReadonlySet<string>;
    readonly facts: SliderSiteFacts;
    readonly language: string | null;
    /** Reviewed translations of the slider's words by key (`page.s-<id>.`); null: the English. */
    readonly translated?: Readonly<Record<string, string>> | null;
    readonly now: Temporal.Instant;
    /** What the owners of the offers said, by offer key; an offer not in it is hidden. */
    readonly offers?: ReadonlyMap<string, SiteOfferAnswer>;
    /** The Market's zone, for weekly hours (PR 3.1); null: a weekly slide is hidden. */
    readonly zone?: string | null;
    /**
     * The page being drawn, for slides limited to categories or stores (PR 3.1): its category and
     * every one above it, its store. Absent: a page of neither, so such slides are left out.
     */
    readonly page?: { readonly categoryPath: readonly string[]; readonly sellerId: string | null };
  },
): PublicSlider | null {
  const document = slidesForPage(stored, state.page ?? { categoryPath: [], sellerId: null });
  const offers = state.offers ?? new Map<string, SiteOfferAnswer>();
  const facts = statusFactsOf(state.facts);
  const links = new Map<string, SliderLinkStatus>();
  for (const slide of document.slides) {
    if (slide.target !== null) links.set(slide.id, sliderLinkStatus(slide.target, facts));
  }
  const statuses = slideStatuses(
    document,
    state.off,
    links,
    state.now,
    offerStatesAt(offers, state.now),
    state.zone ?? null,
  );
  const slides = document.slides.flatMap((slide): PublicSlide[] => {
    if (statuses.get(slide.id) !== 'live') return [];
    const href = slide.target === null ? null : hrefOf(slide.target, state.facts);
    // Live a moment ago, but its owner gave no address: hidden, never a link that opens nothing.
    if (slide.target !== null && href === null) return [];
    const words = slideWordsIn(id, slide, state.translated ?? null);
    return [
      {
        id: slide.id,
        style: slide.style,
        textSide: slide.textSide,
        background: slide.background,
        image: slide.picture === null ? null : pictureFor(slide.picture, state.language, words.alt),
        label: words.label,
        headline: words.headline,
        text: words.text,
        buttonLabel: words.buttonLabel,
        href,
        sponsored: slide.sponsored,
        offer: offerLineOf(slide, offers),
        device: slide.show.device,
      },
    ];
  });
  if (slides.length === 0) return null;
  const { title, seeAll, ...display } = document.display;
  // A See all link that does not open now is left out; the row and its title stay.
  const seeAllHref =
    seeAll !== null && sliderLinkStatus(seeAll, facts) === 'live'
      ? hrefOf(seeAll, state.facts)
      : null;
  const heading =
    document.view === 'hero' || (title === null && seeAllHref === null)
      ? null
      : {
          title: title === null ? null : sliderTitleIn(id, title, state.translated ?? null),
          href: seeAllHref,
        };
  return { id, view: document.view, display, heading, slides };
}
