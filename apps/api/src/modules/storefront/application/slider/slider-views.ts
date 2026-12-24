import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { Problems } from '../../domain/fields';
import type { SliderLinkStatus } from '../../domain/slider-targets';
import type { SliderWarning } from '../../domain/slider-warnings';
import type {
  SLIDE_BACKGROUNDS,
  SLIDE_STYLES,
  SLIDER_LIMITS,
  SliderChanges,
  SliderDocument,
  SlideOfferState,
  SlideSiteStatus,
} from '../../domain/sliders';
import type { SiteOfferHold } from '../../domain/slider-offers';
import type { WireOfferLine } from '../../domain/slider-public';

// What the admin routes of the sliders answer (CMS › Sliders). Times are instants and admins are
// named by display name only; the account ids never leave the server.

export type SliderFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: 'storefront.slider-not-found' }
  /** Another admin changed the slider (or added one) since this screen was loaded. */
  | { readonly code: 'storefront.conflict' }
  | { readonly code: 'storefront.sliders-full' }
  | { readonly code: 'storefront.slider-version-limit' }
  /**
   * Each place that stops a publish: something lacks, a text names a certification, a link is not
   * live, too many slides. A resume and a slide's switch answer it for a certification claim.
   */
  | { readonly code: 'storefront.slider-incomplete'; readonly fields: Problems }
  | { readonly code: 'storefront.nothing-to-publish' }
  | { readonly code: 'storefront.version-not-found' }
  /** Only a published slider can be paused. */
  | { readonly code: 'storefront.slider-not-published' }
  /** Buyers may see it: pause it before it is archived. */
  | { readonly code: 'storefront.slider-live' }
  /** A page holds it, in its draft or its published version: remove it there first. */
  | { readonly code: 'storefront.slider-in-use' }
  /** The published version has no such slide. */
  | { readonly code: 'storefront.slider-slide-not-found' }
  /** Switching the slide on would show buyers a link that opens nothing. */
  | { readonly code: 'storefront.slider-slide-link' }
  /** Switching the slide on would follow an offer that is over or cannot be advertised (PR 1.5). */
  | { readonly code: 'storefront.slider-slide-offer' }
  | { readonly code: 'storefront.slider-too-many-live' };

/**
 * An offer the slides follow, for the panel (PR 1.5): what it does now and, when it is held, why;
 * `label` is the offer's or the product's name (staff only); `line` what the site writes.
 * `status: unavailable` when its owner did not answer, `missing` when it cannot be followed.
 */
export interface SliderOfferView {
  readonly status: 'found' | 'missing' | 'unavailable';
  readonly state: SlideOfferState;
  readonly heldBy: SiteOfferHold | null;
  readonly label: string | null;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly timeZone: string | null;
  /** Amounts as decimal strings: a JSON answer cannot carry the domain's bigint amounts. */
  readonly line: WireOfferLine | null;
}

/** The admin who made a change, by name only: null when identity could not name them. */
export interface SliderActorView {
  readonly displayName: string | null;
}

/** `draft`: never published; `changed`: published, with changes buyers do not see yet. */
export type SliderStatus = 'draft' | 'published' | 'changed' | 'paused';

export interface SliderRowView {
  readonly id: Id<'StorefrontSlider'>;
  readonly name: string;
  readonly view: SliderDocument['view'];
  readonly status: SliderStatus;
  readonly version: number;
  readonly publishedVersion: number | null;
  /** The working copy waits for approval. */
  readonly submitted: boolean;
  readonly slides: {
    /** Slides of the working copy. */
    readonly total: number;
    /** Slides on the site now, wherever the slider is placed; 0 while it is paused. */
    readonly live: number;
  };
  /** How many warnings the published slider has now (the list's "Needs attention"). */
  readonly warnings: number;
  /** A published page shows it, with its module switched on (PR 3.1, the list's "On a page"). */
  readonly onPage: boolean;
  /**
   * The next time a slide of the published version starts or ends by its own times, within the
   * Schedule's 30 days; null for none, a draft or a paused slider (PR 3.1).
   */
  readonly nextChange: {
    readonly at: Temporal.Instant;
    readonly starts: number;
    readonly ends: number;
  } | null;
  readonly updatedAt: Temporal.Instant;
  readonly updatedBy: SliderActorView;
}

export interface SliderListView {
  readonly items: readonly SliderRowView[];
  readonly limits: { readonly sliders: number };
}

export interface SliderVersionView {
  readonly version: number;
  readonly publishedAt: Temporal.Instant;
  readonly publishedBy: SliderActorView;
  readonly restoredFrom: number | null;
  /** Against the version published before it (an empty slider for the first). */
  readonly changes: SliderChanges;
}

/** What the editor shows beside one slide; asked now, never stored in the document. */
export interface SliderSlideView {
  /** The switch; a slide that is not published yet is on. */
  readonly on: boolean;
  /** Whether its target opens now (of the draft when the draft holds the slide); null: none. */
  readonly link: SliderLinkStatus | null;
  /** What its published copy does on the site; null when it is not published. */
  readonly site: SlideSiteStatus | null;
}

export interface SliderAdminView {
  readonly id: Id<'StorefrontSlider'>;
  readonly name: string;
  readonly status: SliderStatus;
  /** The newest version; send it back as `expectedVersion`. */
  readonly version: number;
  readonly hasDraftChanges: boolean;
  /** Since when the whole slider is paused; null when it is not. */
  readonly pausedAt: Temporal.Instant | null;
  /** The working copy waits for approval; null once it changes or is published. */
  readonly submitted: { readonly at: Temporal.Instant; readonly by: SliderActorView } | null;
  readonly draft: {
    readonly document: SliderDocument;
    readonly changedAt: Temporal.Instant;
    readonly changedBy: SliderActorView;
  };
  /** What buyers see while the slider is not paused; null before the first publish. */
  readonly published: {
    readonly version: number;
    readonly document: SliderDocument;
    readonly publishedAt: Temporal.Instant;
  } | null;
  /** Every slide of the draft and of the published version, by id. */
  readonly slides: Readonly<Record<string, SliderSlideView>>;
  /**
   * What the published slider needs an admin for now (PR 4.2): a slide ending soon, a slide whose
   * link no longer opens, a slide phones show without a phone picture, or no slide to show on a page
   * that shows it. Empty for a draft or a paused slider.
   */
  readonly warnings: readonly SliderWarning[];
  /** Whether the draft's See all link (Peek and Cards) opens now; null: none, or a Hero view. */
  readonly seeAllLink: SliderLinkStatus | null;
  /** The offers the draft and the published version follow, by offer key (`slideOfferKey`). */
  readonly offers: Readonly<Record<string, SliderOfferView>>;
  /** What the draft lacks before it can be published, by path. */
  readonly missing: Problems;
  /** Draft texts that hold a blocked word: a warning only, by path; never the text or the word. */
  readonly blockedFields: readonly string[];
  /** Published versions, newest first. */
  readonly versions: readonly SliderVersionView[];
  readonly choices: {
    readonly views: readonly string[];
    readonly heights: readonly string[];
    readonly cardShapes: readonly string[];
    readonly indicators: readonly string[];
    readonly autoplay: readonly string[];
    readonly styles: typeof SLIDE_STYLES;
    readonly textSides: readonly string[];
    readonly backgrounds: typeof SLIDE_BACKGROUNDS;
    readonly targetKinds: readonly string[];
    readonly limits: typeof SLIDER_LIMITS;
  };
}
