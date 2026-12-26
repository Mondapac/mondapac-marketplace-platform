// The sliders of the buyer site as the API answers them (storefront, slider PR 1.1;
// docs/modules/storefront/slider.md). The document holds ids and the admin's own words only: names
// and whether a link opens now are read beside it (use-slide-facts.ts).

import { PAGE_READ_PERMISSION } from '../pages/page-types.ts';

export const SLIDERS_PATH = '/content/sliders';
export const SLIDERS_API_PATH = 'storefront/admin/sliders';
/** The super list (PR 3.1): one view and page, the tab counts, the file and the saved filters. */
export const SLIDERS_LIST_API_PATH = 'storefront/admin/sliders/list';
export const SLIDERS_SCHEDULE_API_PATH = 'storefront/admin/sliders/schedule';
export const SLIDERS_SCHEDULE_PATH = '/content/sliders/schedule';
export const SLIDERS_SAVED_KEY = 'admin.storefront.sliders';
export const sliderApiPath = (id: string): string => `storefront/admin/sliders/${id}`;

export const SLIDER_READ_PERMISSION = 'storefront.slide.read';
const EDIT_PERMISSION = 'storefront.slide.edit';
const PAUSE_PERMISSION = 'storefront.slide.pause';
const PUBLISH_PERMISSION = 'storefront.slide.publish';
/** The keys of the lists a store and a brand are picked from. */
const SELLERS_PERMISSION = 'sellers.seller.view';
const BRANDS_PERMISSION = 'catalog.brand.read';
/** The key of the list a platform offer is picked from. */
const PROMOTIONS_PERMISSION = 'promotions.promotion.view';

export type SlideTarget =
  | { readonly kind: 'site-page' | 'info-page'; readonly key: string }
  | {
      readonly kind: 'landing-page' | 'category' | 'product' | 'seller' | 'brand';
      readonly id: string;
    };

export const SLIDE_STYLES = ['beside', 'over', 'picture-only'] as const;
export type SlideStyle = (typeof SLIDE_STYLES)[number];
export const TEXT_SIDES = ['start', 'center', 'end'] as const;
export type TextSide = (typeof TEXT_SIDES)[number];
export const BACKGROUNDS = ['plain', 'soft', 'brand', 'dark'] as const;
export type SlideBackground = (typeof BACKGROUNDS)[number];
/** Full width, one large card with the edge of the next, a row of cards (PR 2.1). */
export const VIEWS = ['hero', 'peek', 'cards'] as const;
export type SliderViewKind = (typeof VIEWS)[number];
export const HEIGHTS = ['low', 'medium', 'high'] as const;
/** A Peek slider is never high. */
export const PEEK_HEIGHTS = ['low', 'medium'] as const;
export const CARD_SHAPES = ['portrait', 'square', 'landscape', 'round'] as const;
export const INDICATORS = ['dots', 'titles', 'counter'] as const;
export const AUTOPLAY = ['off', 'desktop', 'everywhere'] as const;

export interface PictureFile {
  /** A picture of the slide image library, or the key of a ready-made one. */
  readonly ref: string;
  readonly alt: string | null;
}
export interface LanguagePicture extends PictureFile {
  readonly language: string;
}
/** The point that stays in view when a frame cuts a picture, in whole percent from the top left. */
export interface PictureFocus {
  readonly x: number;
  readonly y: number;
}
export const CENTRE: PictureFocus = { x: 50, y: 50 };
/** A picture of the library in its tall 4:5 size that a phone shows instead (slider PR 2.2). */
export interface PhonePicture {
  readonly ref: string;
  readonly focus: PictureFocus;
}
export interface SlidePicture extends PictureFile {
  readonly focus: PictureFocus;
  /** Null: a phone shows the main picture, cut around its focus. */
  readonly phone: PhonePicture | null;
  readonly languages: readonly LanguagePicture[];
}
/** The offer a slide follows (PR 1.5): it starts and ends with it. */
export type SlideOfferRef =
  | { readonly kind: 'product-special'; readonly productId: string }
  | { readonly kind: 'promotion'; readonly id: string }
  | { readonly kind: 'first-order' };
export type SlideWhen =
  | { readonly kind: 'always' }
  | { readonly kind: 'dates'; readonly startsAt: string | null; readonly endsAt: string | null }
  | { readonly kind: 'offer'; readonly offer: SlideOfferRef; readonly showLine: boolean }
  | {
      /** Every week on these days (1 Monday … 7 Sunday) between two times of the Market's clock (PR 3.1). */
      readonly kind: 'weekly';
      readonly days: readonly number[];
      readonly from: string;
      readonly to: string;
      readonly startsAt: string | null;
      readonly endsAt: string | null;
    };

/** Every screen, phones only or wide screens only: the site hides the slide with CSS (PR 3.1). */
export const SLIDE_DEVICES = ['all', 'phone', 'desktop'] as const;
export type SlideDevice = (typeof SLIDE_DEVICES)[number];
/** Where a slide shows (PR 3.1). Empty lists: on every page the slider is placed on. */
export interface SlideShow {
  readonly device: SlideDevice;
  /** Only on these category pages and their sub-categories (at most 20). */
  readonly categories: readonly string[];
  /** Only on these store pages (at most 20). */
  readonly sellers: readonly string[];
}
export const SHOW_EVERYWHERE: SlideShow = { device: 'all', categories: [], sellers: [] };
export const SHOW_TARGETS_MAX = 20;

/** The key the API keeps an offer's answer under (`SliderView.offers`). */
export const slideOfferKey = (ref: SlideOfferRef): string =>
  ref.kind === 'first-order'
    ? 'first-order'
    : ref.kind === 'product-special'
      ? `product-special:${ref.productId}`
      : `promotion:${ref.id}`;

export interface Slide {
  /** Kept in every version: the switch goes by it. A copy gets a new one. */
  readonly id: string;
  readonly style: SlideStyle;
  readonly textSide: TextSide;
  readonly background: SlideBackground;
  readonly picture: SlidePicture | null;
  readonly label: string | null;
  readonly headline: string | null;
  readonly text: string | null;
  readonly buttonLabel: string | null;
  readonly target: SlideTarget | null;
  readonly when: SlideWhen;
  /** Older drafts may lack it: read with {@link showOf}. */
  readonly show?: SlideShow;
  readonly sponsored: boolean;
}
export const showOf = (slide: Slide): SlideShow => slide.show ?? SHOW_EVERYWHERE;
export interface SliderDisplay {
  readonly height: (typeof HEIGHTS)[number];
  readonly indicator: (typeof INDICATORS)[number];
  readonly autoplay: (typeof AUTOPLAY)[number];
  readonly seconds: number;
  /** Cards: how many show side by side on a wide screen. */
  readonly cardsPerView: number;
  readonly cardShape: (typeof CARD_SHAPES)[number];
  /** Peek and Cards: the section's title above the row. */
  readonly title: string | null;
  /** Peek and Cards: what See all beside the title opens. */
  readonly seeAll: SlideTarget | null;
}
export interface SliderDocument {
  readonly view: SliderViewKind;
  readonly display: SliderDisplay;
  readonly fallbackSlideId: string | null;
  readonly slides: readonly Slide[];
}

export interface SliderLimits {
  readonly sliders: number;
  readonly name: number;
  readonly versions: number;
  readonly slides: number;
  /** Hero and Peek slides on the site at one moment. */
  readonly live: number;
  /** Cards on the site at one moment, and the fewest a Cards slider is published with. */
  readonly liveCards: number;
  readonly minCards: number;
  readonly minCardsPerView: number;
  readonly maxCardsPerView: number;
  /** The title of a Peek or Cards slider. */
  readonly title: number;
  readonly label: number;
  readonly headline: number;
  readonly text: number;
  readonly buttonLabel: number;
  readonly alt: number;
  readonly languages: number;
  readonly minSeconds: number;
  readonly maxSeconds: number;
}

export type SlideLinkStatus =
  | 'live'
  | 'page-not-live'
  | 'category-hidden'
  | 'product-not-live'
  | 'seller-not-live'
  | 'brand-not-live'
  | 'unknown';
/** What the published copy of a slide does on the site now. */
export type SlideSiteStatus =
  | 'live'
  | 'standby'
  | 'scheduled'
  | 'ended'
  | 'off'
  | 'link-problem'
  | 'unknown'
  | 'offer-waiting'
  | 'offer-ended'
  | 'offer-held';
export type SliderStatus = 'draft' | 'published' | 'changed' | 'paused';

interface AdminName {
  readonly displayName: string | null;
}
export interface PlaceProblem {
  readonly path: string;
  readonly code: string;
}
export interface SliderVersion {
  readonly version: number;
  readonly publishedAt: string;
  readonly publishedBy: AdminName;
  readonly restoredFrom: number | null;
  readonly changes: {
    readonly added: number;
    readonly removed: number;
    readonly changed: number;
    readonly reordered: boolean;
    readonly display: boolean;
  };
}
export interface SlideState {
  readonly on: boolean;
  readonly link: SlideLinkStatus | null;
  /** Null: the slide is not published. */
  readonly site: SlideSiteStatus | null;
}

interface WireMoney {
  /** Minor units as a decimal string. */
  readonly amount: string;
  readonly currency: string;
}
/** Why an offer is stopped for now. */
export type SlideOfferHold =
  | 'paused'
  | 'pending-approval'
  | 'promotions-off'
  | 'first-order-off'
  | 'tax-ruling'
  | 'budget-too-small'
  | 'budget-used-up'
  | 'outside-hours';
/** What the owner of an offer says of it now, read beside the draft (never stored in it). */
export interface SlideOfferView {
  readonly status: 'found' | 'missing' | 'unavailable';
  readonly state: 'live' | 'scheduled' | 'waiting' | 'ended' | 'held' | 'unknown';
  readonly heldBy: SlideOfferHold | null;
  /** The promotion's or the product's name. */
  readonly label: string | null;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly timeZone: string | null;
  readonly line:
    | {
        readonly kind: 'price';
        readonly price: WireMoney;
        readonly was: WireMoney | null;
        readonly from: boolean;
      }
    | {
        readonly kind: 'reward';
        readonly reward:
          | { readonly kind: 'percent'; readonly bps: number }
          | { readonly kind: 'fixed'; readonly amount: WireMoney };
      }
    | null;
}

/** One slider with its draft (`GET storefront/admin/sliders/:id`; every write answers it too). */
export interface SliderView {
  readonly id: string;
  readonly name: string;
  readonly status: SliderStatus;
  readonly version: number;
  readonly hasDraftChanges: boolean;
  readonly pausedAt: string | null;
  readonly submitted: { readonly at: string; readonly by: AdminName } | null;
  readonly draft: {
    readonly document: SliderDocument;
    readonly changedAt: string;
    readonly changedBy: AdminName;
  };
  readonly published: {
    readonly version: number;
    readonly document: SliderDocument;
    readonly publishedAt: string;
  } | null;
  readonly slides: Readonly<Record<string, SlideState>>;
  /** What the published slider needs an admin for now (PR 4.2); empty for a draft or a paused one. */
  readonly warnings: readonly SliderWarning[];
  /** Whether the draft's See all link opens now; null: none, or a Hero slider. */
  readonly seeAllLink?: SlideLinkStatus | null;
  /** The offers the draft's and the published slides follow, by {@link slideOfferKey}. */
  readonly offers?: Readonly<Record<string, SlideOfferView>>;
  readonly missing: readonly PlaceProblem[];
  readonly blockedFields: readonly string[];
  readonly versions: readonly SliderVersion[];
  readonly choices: { readonly limits: SliderLimits };
}

/** What a published slider needs an admin for (slider PR 4.2). */
export type SliderWarning =
  | { readonly code: 'no-live-slide' }
  | { readonly code: 'link-broken'; readonly slideId: string }
  | { readonly code: 'ending-soon'; readonly slideId: string; readonly endsAt: string }
  | { readonly code: 'no-phone-picture'; readonly slideId: string };

export interface SliderRow {
  readonly id: string;
  readonly name: string;
  readonly view: SliderViewKind;
  readonly status: SliderStatus;
  readonly version: number;
  readonly publishedVersion: number | null;
  readonly submitted: boolean;
  readonly slides: { readonly total: number; readonly live: number };
  /** How many warnings the published slider has now: the list's Needs attention. */
  readonly warnings: number;
  readonly updatedAt: string;
  readonly updatedBy: AdminName;
  /** A published page shows it (PR 3.1). */
  readonly onPage?: boolean;
  /** The next start or end of a slide by its own times within 30 days (PR 3.1). */
  readonly nextChange?: {
    readonly at: string;
    readonly starts: number;
    readonly ends: number;
  } | null;
}
export interface SliderList {
  readonly items: readonly SliderRow[];
  readonly limits: { readonly sliders: number };
}

export interface SliderGates {
  /** Create, save, rename, send for approval, archive, restore, and upload a picture. */
  readonly canEdit: boolean;
  /** Pause a slider and switch a slide off, at once. */
  readonly canPause: boolean;
  /** Publish, resume and switch a slide on. */
  readonly canPublish: boolean;
  readonly canPickStores: boolean;
  readonly canPickBrands: boolean;
  readonly canPickPromotions: boolean;
  /** Preview page: it shows a page, so it needs the pages' read key too. */
  readonly canPreviewPage: boolean;
}
export const sliderGatesOf = (keys: readonly string[]): SliderGates => ({
  canEdit: keys.includes(EDIT_PERMISSION),
  canPause: keys.includes(PAUSE_PERMISSION),
  canPublish: keys.includes(PUBLISH_PERMISSION),
  canPickStores: keys.includes(SELLERS_PERMISSION),
  canPickBrands: keys.includes(BRANDS_PERMISSION),
  canPickPromotions: keys.includes(PROMOTIONS_PERMISSION),
  canPreviewPage: keys.includes(PAGE_READ_PERMISSION),
});
