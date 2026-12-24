import { Temporal } from '@mondapac/shared-kernel';
import type { SliderLinkStatus } from './slider-targets';
import {
  slideEndOf,
  slideStatuses,
  type SlideOfferState,
  type SliderDocument,
  type SlideSiteStatus,
} from './sliders';

// What a slider needs an admin for (slider design v5, section 9, PR 4.2), worked out from the
// published version, the switches, the link owners' answers and the clock, never stored in the
// document. The editor and the list ask it on every read; the hourly health check asks the same
// and rings the panel's bell once for each new one. Pure.

/** The warnings that ring the bell, in the order the panel lists them. */
export const SLIDER_ALERTS = [
  'no-live-slide',
  'link-broken',
  'ending-soon',
  'no-phone-picture',
] as const;
export type SliderAlert = (typeof SLIDER_ALERTS)[number];

/** A slide shown now that ends within this many hours is "ending soon". */
export const ENDING_SOON_HOURS = 72;

export type SliderWarning =
  /** A published page shows the slider, and buyers see no slide of it now. */
  | { readonly code: 'no-live-slide' }
  /** A slide that is switched on and has not ended has a link that no longer opens. */
  | { readonly code: 'link-broken'; readonly slideId: string }
  /** A slide buyers see now ends within {@link ENDING_SOON_HOURS} hours. */
  | { readonly code: 'ending-soon'; readonly slideId: string; readonly endsAt: string }
  /** A slide phones show has a picture, and none in the tall shape made for a phone. */
  | { readonly code: 'no-phone-picture'; readonly slideId: string };

/**
 * A slide in one of these is not coming to a phone as it stands: over, switched off, held by its
 * link (a warning of its own) or not known. Any other shows or waits its turn, so its missing phone
 * picture stays one warning, which does not come and go (and ring) with weekly hours or the
 * fallback's turns.
 */
const NOT_COMING: ReadonlySet<SlideSiteStatus | undefined> = new Set<SlideSiteStatus | undefined>([
  'ended',
  'off',
  'link-problem',
  'unknown',
  'offer-ended',
  undefined,
]);

export interface SliderWarningFacts {
  /** The published version; null before the first publish. */
  readonly document: SliderDocument | null;
  readonly paused: boolean;
  /** A published page holds the slider, with its module switched on. */
  readonly shown: boolean;
  readonly off: ReadonlySet<string>;
  /** Link status by slide id; a slide with a target that is absent is `unknown`. */
  readonly links: ReadonlyMap<string, SliderLinkStatus>;
  /**
   * The state of each offer a slide follows (PR 1.5), by offer key; an offer that is absent is
   * `unknown`. A slide that follows an offer ends with it, so it is never "ending soon" by dates.
   */
  readonly offers?: ReadonlyMap<string, SlideOfferState>;
  /** The main pictures (their refs) whose upload has its own tall size, which phones show. */
  readonly tall: ReadonlySet<string>;
  readonly now: Temporal.Instant;
  /** The Market's zone, for weekly hours (PR 3.1); null: a weekly slide is `unknown`. */
  readonly zone?: string | null;
}

/**
 * The slider's warnings now. A draft or a paused slider has none: buyers see nothing of it, by
 * the admin's own choice. An owner that did not answer (`unknown`) gives no warning, never a
 * guess.
 */
export function sliderWarnings(facts: SliderWarningFacts): SliderWarning[] {
  const { document, now } = facts;
  if (document === null || facts.paused) return [];
  const statuses = slideStatuses(
    document,
    facts.off,
    facts.links,
    now,
    facts.offers,
    facts.zone ?? null,
  );
  const unanswered = [...statuses.values()].some((status) => status === 'unknown');
  const warnings: SliderWarning[] = [];
  if (facts.shown && !unanswered && ![...statuses.values()].includes('live')) {
    warnings.push({ code: 'no-live-slide' });
  }
  const soon = now.add({ hours: ENDING_SOON_HOURS });
  for (const slide of document.slides) {
    const status = statuses.get(slide.id);
    if (status === 'link-problem' && !facts.off.has(slide.id)) {
      warnings.push({ code: 'link-broken', slideId: slide.id });
    }
    // A card always draws its wide picture, also on a phone.
    if (
      document.view !== 'cards' &&
      slide.show.device !== 'desktop' &&
      slide.picture !== null &&
      slide.picture.phone === null &&
      !facts.tall.has(slide.picture.ref) &&
      !NOT_COMING.has(status)
    ) {
      warnings.push({ code: 'no-phone-picture', slideId: slide.id });
    }
    // A dated or weekly slide's own last day; an offer slide ends with its offer.
    const endsAt = slideEndOf(slide);
    if (status !== 'live' || endsAt === null) continue;
    if (Temporal.Instant.compare(endsAt, soon) <= 0) {
      warnings.push({ code: 'ending-soon', slideId: slide.id, endsAt: endsAt.toString() });
    }
  }
  return warnings;
}

/**
 * What makes a warning new for the bell: the same slide ending at another time, or breaking again
 * after it was fixed, rings again.
 */
export function warningKey(warning: SliderWarning): string {
  switch (warning.code) {
    case 'no-live-slide':
      return warning.code;
    case 'link-broken':
    case 'no-phone-picture':
      return `${warning.code}:${warning.slideId}`;
    case 'ending-soon':
      return `${warning.code}:${warning.slideId}:${warning.endsAt}`;
  }
}

/**
 * The most alert keys kept per slider: 30 slides, at most two kinds each at one time (a broken link
 * comes alone), and the slider's own. A CHECK of `storefront.slider_health` says the same.
 */
export const MAX_ALERT_KEYS = 61;

/**
 * The bell's answer to a check: the alerts to ring (one per kind, however many slides) and the keys
 * to keep. A key that is no longer a warning is dropped, so it rings again if it comes back.
 */
export function newAlerts(
  warnings: readonly SliderWarning[],
  rung: ReadonlySet<string>,
): { readonly ring: readonly SliderAlert[]; readonly keep: readonly string[] } {
  const keys = warnings.map((warning) => ({ warning, key: warningKey(warning) }));
  const ring = new Set(keys.filter(({ key }) => !rung.has(key)).map(({ warning }) => warning.code));
  return {
    ring: SLIDER_ALERTS.filter((alert) => ring.has(alert)),
    keep: [...new Set(keys.map(({ key }) => key))].sort().slice(0, MAX_ALERT_KEYS),
  };
}
