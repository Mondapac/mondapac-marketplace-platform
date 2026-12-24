import { under } from '../shell/breakpoints.ts';
import type { PictureSet } from '../storefront/picture-set.ts';
import { DEFAULT_REST_DAYS } from './popup-memory.ts';
import type { WordOffer } from './popup-offer-words.ts';
import { imageSetOf, imageSrcOf, plainText, sitePath } from '../storefront/slides.ts';

// The popups the API answers (`GET storefront/popup`: up to three, best first), checked field by
// field like the slides: the body is untrusted and a popup that fails any check is dropped whole
// (never shown in part); the others of the answer stay.
// Texts are plain (no markup, no URL); the button path is a site path from the API's allow-list,
// checked again here; the picture is only ever our own media origin.

export const POPUP_TRIGGERS = ['delay', 'scroll', 'second-page', 'exit-intent'] as const;
export type PopupTriggerName = (typeof POPUP_TRIGGERS)[number];

export interface PopupView {
  readonly id: string;
  readonly versionNo: number;
  readonly format: 'modal' | 'top-bar';
  readonly eyebrow?: string;
  readonly headline: string;
  readonly body?: string;
  readonly ctaLabel: string;
  readonly href: string;
  readonly dismissLabel?: string;
  /** A top bar whose text stands at the start of the line; absent: in the middle. */
  readonly alignment?: 'start';
  readonly image?: {
    readonly src: string;
    readonly alt: string;
    readonly decorative: boolean;
    readonly set?: PictureSet;
    /** The picture phones show instead; it shows the same thing, so it carries the same `alt`. */
    readonly phone?: { readonly src: string; readonly alt: string; readonly set?: PictureSet };
  };
  readonly trigger: PopupTriggerName;
  readonly delaySeconds: number;
  /** Days a closed popup rests; null: never again after it is closed. */
  readonly restDays: number | null;
  readonly maxViews: number;
  /** The big number of the linked offer ("$10 off"), written from the offer by the API or, for a
   * page in another language, by ./popup-offer-words.ts; never by an admin. */
  readonly offerText?: string;
  /** The terms line of the linked offer, written the same way; always present with `offerText`. */
  readonly terms?: string;
}

/** What the browser gets for a page: the ranked popups and the Market's two rules for all of them. */
export interface PopupAnswer {
  readonly popups: readonly PopupView[];
  /** Days without any popup after the buyer closes one; 0: only each popup's own rest. */
  readonly globalRestDays: number;
  /** Popups wait while the cart has items. */
  readonly holdWithCart: boolean;
}

/** No popup: an unknown page, a failed read, sample data. */
export const NO_POPUPS: PopupAnswer = {
  popups: [],
  globalRestDays: DEFAULT_REST_DAYS,
  holdWithCart: false,
};

/** Popups in one answer at most (the API's own limit, kept in step on purpose). */
export const MAX_POPUPS = 3;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** The first path segments a button may open (the API's own allow-list, kept in step on purpose). */
const PATH_ROOTS = new Set([
  '',
  'offers',
  'express',
  'certified',
  'sellers',
  'search',
  'c',
  'p',
  's',
  'l',
  'help',
]);

/** Texts of another language may be twice as long as the English limit (the store's own rule). */
const translated = (max: number) => max * 2;

/** Keeps the API's own offer text: an English page, or a caller without a language. */
const AS_WRITTEN: WordOffer = () => null;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === null || value === undefined) return undefined;
  const text = plainText(value, max);
  return text === undefined ? null : text;
}

/** The popup picture is at most as wide as the card: the page on a phone, a fixed card above. */
const POPUP_IMAGE_SIZES = `${under('tablet')} 100vw, 480px`;

/**
 * The ranked popups of an answer body, each checked on its own: `popups` (best first, at most
 * three), or the single `popup` of an API that predates the list.
 */
export function popupsOf(
  body: unknown,
  mediaOrigin: string | null,
  wordOffer: WordOffer = AS_WRITTEN,
): PopupView[] {
  if (!isObject(body)) return [];
  const list = Array.isArray(body.popups)
    ? body.popups.slice(0, MAX_POPUPS)
    : body.popup === undefined
      ? []
      : [body.popup];
  const seen = new Set<string>();
  const views: PopupView[] = [];
  for (const raw of list) {
    const view = popupOf(raw, mediaOrigin, wordOffer);
    if (view === null || seen.has(view.id)) continue;
    seen.add(view.id);
    views.push(view);
  }
  return views;
}

/** An answer body, checked; a rule that is absent or not valid is its default. */
export function popupAnswerOf(
  body: unknown,
  mediaOrigin: string | null,
  wordOffer: WordOffer = AS_WRITTEN,
): PopupAnswer {
  const { globalRestDays: rest, holdWithCart } = isObject(body) ? body : {};
  const valid = typeof rest === 'number' && Number.isInteger(rest) && rest >= 0 && rest <= 30;
  return {
    popups: popupsOf(body, mediaOrigin, wordOffer),
    globalRestDays: valid ? rest : DEFAULT_REST_DAYS,
    holdWithCart: holdWithCart === true,
  };
}

/** One popup of an answer, or null when it fails a check. */
export function popupOf(
  raw: unknown,
  mediaOrigin: string | null,
  wordOffer: WordOffer = AS_WRITTEN,
): PopupView | null {
  if (!isObject(raw)) return null;
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  if (typeof raw.versionNo !== 'number' || !Number.isInteger(raw.versionNo)) return null;
  if (raw.format !== 'modal' && raw.format !== 'top-bar') return null;
  const headline = plainText(raw.headline, translated(60));
  const ctaLabel = plainText(raw.ctaLabel, translated(24));
  if (headline === undefined || ctaLabel === undefined) return null;
  const eyebrow = optionalText(raw.eyebrow, translated(40));
  const text = optionalText(raw.body, translated(160));
  const dismissLabel = optionalText(raw.dismissLabel, translated(24));
  if (eyebrow === null || text === null || dismissLabel === null) return null;
  const href = sitePath(raw.href);
  if (href === undefined || !PATH_ROOTS.has(href.slice(1).split(/[/?]/u)[0] ?? '')) return null;
  if (!POPUP_TRIGGERS.includes(raw.trigger as PopupTriggerName)) return null;
  const delay = raw.delaySeconds;
  if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 60) return null;
  const rest = raw.restDays;
  if (
    rest !== null &&
    (typeof rest !== 'number' || !Number.isInteger(rest) || rest < 1 || rest > 30)
  ) {
    return null;
  }
  const max = raw.maxViews;
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 10) return null;
  // The offer's big number and its terms come together or not at all: an offer is never shown
  // without the terms the API wrote for it (ACCC: the terms sit next to the offer).
  const offerText = optionalText(raw.offerText, 40);
  const terms = optionalText(raw.terms, 300);
  if (offerText === null || terms === null || (offerText === undefined) !== (terms === undefined)) {
    return null;
  }
  const worded = offerText === undefined ? null : wordOffer(raw.offer);
  let image: PopupView['image'];
  if (raw.image !== null && raw.image !== undefined) {
    if (!isObject(raw.image) || typeof raw.image.decorative !== 'boolean') return null;
    const src = imageSrcOf(raw.image, mediaOrigin);
    if (src === undefined) return null;
    const alt = raw.image.decorative ? '' : plainText(raw.image.alt, translated(160));
    if (alt === undefined) return null;
    const set = imageSetOf(raw.image, mediaOrigin, POPUP_IMAGE_SIZES);
    let phone: NonNullable<PopupView['image']>['phone'];
    if (raw.image.phone !== null && raw.image.phone !== undefined) {
      if (!isObject(raw.image.phone)) return null;
      const phoneSrc = imageSrcOf(raw.image.phone, mediaOrigin);
      if (phoneSrc === undefined) return null;
      const phoneSet = imageSetOf(raw.image.phone, mediaOrigin, POPUP_IMAGE_SIZES);
      phone = { src: phoneSrc, alt, ...(phoneSet === undefined ? {} : { set: phoneSet }) };
    }
    image = {
      src,
      alt,
      decorative: raw.image.decorative,
      ...(set === undefined ? {} : { set }),
      ...(phone === undefined ? {} : { phone }),
    };
  }
  return {
    id: raw.id.toLowerCase(),
    versionNo: raw.versionNo,
    format: raw.format,
    ...(eyebrow === undefined ? {} : { eyebrow }),
    headline,
    ...(text === undefined ? {} : { body: text }),
    ctaLabel,
    href,
    ...(dismissLabel === undefined ? {} : { dismissLabel }),
    // Only a look: any other value, or none from an older API, is the middle.
    ...(raw.format === 'top-bar' && raw.alignment === 'start' ? { alignment: 'start' } : {}),
    ...(image === undefined ? {} : { image }),
    trigger: raw.trigger as PopupTriggerName,
    delaySeconds: delay,
    restDays: rest,
    maxViews: max,
    ...(offerText === undefined ? {} : { offerText }),
    ...(terms === undefined ? {} : { terms }),
    ...worded,
  };
}
