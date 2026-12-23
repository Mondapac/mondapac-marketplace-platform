import type { Temporal } from '@mondapac/shared-kernel';
import { siteLinkOf, type SiteLinkFacts } from './site-links';
import { sliderLinkStatus, type SliderLinkStatus, type SliderTarget } from './slider-targets';
import { slideWordsIn } from './slider-texts';
import {
  slideStatuses,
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
  /** A ready-made picture (its key) or a library one; `alt` is empty for decoration. */
  readonly image: { readonly ref: string; readonly alt: string } | null;
  /** A path of this site; null: the slide opens nothing. */
  readonly href: string | null;
}

export interface PublicSlider {
  readonly id: string;
  readonly view: SliderDocument['view'];
  readonly display: SliderDisplay;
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

/**
 * The picture for the buyer's language. One made for that language has its own description; the
 * slide's own picture takes its description in the buyer's language (`ownAlt`).
 */
const pictureFor = (picture: SlidePicture, language: string | null, ownAlt: string | null) => {
  const own = picture.languages.find((entry) => entry.language === language);
  return own === undefined
    ? { ref: picture.ref, alt: ownAlt ?? '' }
    : { ref: own.ref, alt: own.alt ?? '' };
};

/** The slider as buyers see it at `now`, or null when it has nothing to show. */
export function publicSliderOf(
  id: string,
  document: SliderDocument,
  state: {
    readonly off: ReadonlySet<string>;
    readonly facts: SliderSiteFacts;
    readonly language: string | null;
    /** Reviewed translations of the slider's words by key (`page.s-<id>.`); null: the English. */
    readonly translated?: Readonly<Record<string, string>> | null;
    readonly now: Temporal.Instant;
  },
): PublicSlider | null {
  const facts = statusFactsOf(state.facts);
  const links = new Map<string, SliderLinkStatus>();
  for (const slide of document.slides) {
    if (slide.target !== null) links.set(slide.id, sliderLinkStatus(slide.target, facts));
  }
  const statuses = slideStatuses(document, state.off, links, state.now);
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
      },
    ];
  });
  return slides.length === 0
    ? null
    : { id, view: document.view, display: document.display, slides };
}
