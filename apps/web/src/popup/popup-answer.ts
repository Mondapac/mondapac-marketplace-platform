import { under } from '../shell/breakpoints.ts';
import { librarySet, popupSet, tallSet, type PictureSet } from '../storefront/picture-set.ts';
import { DEFAULT_REST_DAYS } from './popup-memory.ts';
import type { WordOffer } from './popup-offer-words.ts';
import { imageSetOf, imageSrcOf, plainText, sitePath } from '../storefront/slides.ts';

// The popups the API answers (`GET storefront/popup`: a few, best first), checked field by
// field like the slides: the body is untrusted and a popup that fails any check is dropped whole
// (never shown in part); the others of the answer stay.
// Texts are plain (no markup, no URL); the button path is a site path from the API's allow-list,
// checked again here; the picture is only ever our own media origin.

export const POPUP_TRIGGERS = [
  'delay',
  'scroll',
  'second-page',
  'exit-intent',
  'page-number',
] as const;
export type PopupTriggerName = (typeof POPUP_TRIGGERS)[number];

interface PopupBase {
  readonly id: string;
  readonly versionNo: number;
  readonly format: 'modal' | 'top-bar';
  readonly dismissLabel?: string;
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

/** Words and a button, with a picture beside them or not. */
export interface PopupCard extends PopupBase {
  readonly design?: never;
  readonly eyebrow?: string;
  readonly headline: string;
  readonly body?: string;
  readonly ctaLabel: string;
  readonly href: string;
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
}

/** One designed picture that is the whole popup window (popup upgrade PR 3.7). */
export interface PopupPoster extends PopupBase {
  readonly format: 'modal';
  readonly design: {
    readonly src: string;
    /** The words on the picture: the name of the dialog and of its link. */
    readonly alt: string;
    readonly set: PictureSet;
    /** Width by height, so the popup keeps its room while the picture loads. */
    readonly ratio: number;
    /** The tall 4:5 picture phones show instead, with the same words on it. */
    readonly phone?: { readonly src: string; readonly alt: string; readonly set?: PictureSet };
  };
  /** What the whole picture opens; absent: it is no link. */
  readonly href?: string;
}

export type PopupView = PopupCard | PopupPoster;

/** An uploaded picture of a sign-up form. */
export interface SignUpPicture {
  readonly src: string;
  readonly set?: PictureSet;
}

/** The pictures of a sign-up form in the language of the page; the form itself is never on them. */
export interface SignUpArt {
  /** Beside the headline and the text, or a designed one that says what they would. */
  readonly look: 'picture-text' | 'designed';
  /** Tall (4:5), beside the form. */
  readonly desktop: SignUpPicture;
  /** Wide (8:3), above the form on a phone; absent: a phone shows the text look. */
  readonly phone?: SignUpPicture;
  /** The words and message of the picture; empty: it is decorative. */
  readonly alt: string;
}

/**
 * The site's own form that makes an account, with the admin's words over it (guest sign-up PR 1.1).
 */
export interface PopupSignUp extends PopupBase {
  readonly format: 'modal';
  readonly signUp: true;
  readonly design?: never;
  readonly headline: string;
  readonly body?: string | undefined;
  readonly benefits: readonly string[];
  /** Absent: the text look, which is also what stands in for a picture that cannot be shown. */
  readonly art?: SignUpArt | undefined;
  /** The page of the visit it waits for: it opens there or on a later page. */
  readonly pageNumber: number;
  /** The percent of guests that do not see it, to compare with (./comparison-group.ts). */
  readonly holdoutPercent: number;
}

export type RankedPopup = PopupView | PopupSignUp;

/** What the browser gets for a page: the ranked popups and the Market's two rules for all of them. */
export interface PopupAnswer {
  readonly popups: readonly RankedPopup[];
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

/** The lines of a sign-up form that say what an account is good for (the API's own limit). */
const MAX_BENEFITS = 3;

/** Popups in one answer at most (the API's own limit, kept in step on purpose). */
export const MAX_POPUPS = 4;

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

const LIBRARY_PATH =
  /^\/storefront\/slide-images\/[A-Z]{2}\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(popup|mobile|desktop)$/u;

/** The path of one size of the library picture `key`; undefined when it is not exactly that. */
function libraryPath(
  key: unknown,
  path: unknown,
  size: 'popup' | 'mobile' | 'desktop',
): string | undefined {
  if (typeof path !== 'string') return undefined;
  const match = LIBRARY_PATH.exec(path);
  return match !== null && match[1] === key && match[2] === size ? path : undefined;
}

const isSide = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4096;

/** The designed picture of an answer, or null when any part of it fails a check. */
function designOf(raw: unknown, mediaOrigin: string | null): PopupPoster['design'] | null {
  if (!isObject(raw) || mediaOrigin === null) return null;
  const path = libraryPath(raw.key, raw.popupUrl, 'popup');
  const alt = plainText(raw.description, translated(250));
  if (path === undefined || alt === undefined) return null;
  if (!isSide(raw.width) || !isSide(raw.height)) return null;
  const ratio = raw.width / raw.height;
  // From a square to 4:3, a pixel of rounding aside.
  if (ratio < 0.98 || ratio > 1.36) return null;
  const set = popupSet(mediaOrigin, path, raw.width, DESIGN_SIZES);
  if (set === undefined) return null;
  let phone: PopupPoster['design']['phone'];
  if (raw.phone !== null && raw.phone !== undefined) {
    if (!isObject(raw.phone)) return null;
    const tall = libraryPath(raw.phone.key, raw.phone.mobileUrl, 'mobile');
    if (tall === undefined) return null;
    const phoneSet = tallSet(mediaOrigin, tall, DESIGN_SIZES);
    phone = {
      src: `${mediaOrigin}${tall}`,
      alt,
      ...(phoneSet === undefined ? {} : { set: phoneSet }),
    };
  }
  return {
    src: `${mediaOrigin}${path}`,
    alt,
    set,
    ratio,
    ...(phone === undefined ? {} : { phone }),
  };
}

/** The popup picture is at most as wide as the card: the page on a phone, a fixed card above. */
const POPUP_IMAGE_SIZES = `${under('tablet')} 100vw, 480px`;
const DESIGN_SIZES = POPUP_IMAGE_SIZES;

/**
 * The ranked popups of an answer body, each checked on its own: `popups` (best first), or the single `popup` of an API that predates the list.
 */
export function popupsOf(
  body: unknown,
  mediaOrigin: string | null,
  wordOffer: WordOffer = AS_WRITTEN,
): RankedPopup[] {
  if (!isObject(body)) return [];
  const list = Array.isArray(body.popups)
    ? body.popups.filter(isKnownKind).slice(0, MAX_POPUPS)
    : body.popup === undefined
      ? []
      : [body.popup];
  const seen = new Set<string>();
  const views: RankedPopup[] = [];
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

const LAYOUTS: ReadonlySet<unknown> = new Set(['card', 'picture', 'sign-up']);

/**
 * Whether this site can show an entry of that layout to a buyer. One it cannot (from a newer API) is
 * dropped before the limit is counted, so it never takes the place of another popup.
 */
const isKnownKind = (raw: unknown): boolean =>
  !isObject(raw) || raw.layout === undefined || LAYOUTS.has(raw.layout);

/** What every layout has, checked; null when a part of it fails. */
function sharedOf(raw: Record<string, unknown>, wordOffer: WordOffer): PopupBase | null {
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  if (typeof raw.versionNo !== 'number' || !Number.isInteger(raw.versionNo)) return null;
  if (raw.format !== 'modal' && raw.format !== 'top-bar') return null;
  const dismissLabel = optionalText(raw.dismissLabel, translated(24));
  if (dismissLabel === null) return null;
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
  return {
    id: raw.id.toLowerCase(),
    versionNo: raw.versionNo,
    format: raw.format,
    ...(dismissLabel === undefined ? {} : { dismissLabel }),
    trigger: raw.trigger as PopupTriggerName,
    delaySeconds: delay,
    restDays: rest,
    maxViews: max,
    ...(offerText === undefined ? {} : { offerText }),
    ...(terms === undefined ? {} : { terms }),
    ...worded,
  };
}

/** One popup of an answer, or null when it fails a check. */
export function popupOf(
  raw: unknown,
  mediaOrigin: string | null,
  wordOffer: WordOffer = AS_WRITTEN,
): RankedPopup | null {
  const shared = isObject(raw) ? sharedOf(raw, wordOffer) : null;
  if (!isObject(raw) || shared === null) return null;
  // An API that predates the picture-only popup names no layout.
  if (raw.layout === 'picture') return posterOf(raw, shared, mediaOrigin);
  if (raw.layout === 'sign-up') return signUpOf(raw, shared, mediaOrigin);
  if (!isKnownKind(raw)) return null;
  return cardOf(raw, shared, mediaOrigin);
}

const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** The sizes the two pictures of a sign-up form are drawn at (globals.css, `.pu-side`, `.pu-top`). */
const SIDE_SIZES = '340px';
const TOP_SIZES = `${under('tablet')} 100vw, 420px`;

/**
 * The pictures of a sign-up form, or undefined: the text look. A picture that fails a check costs
 * the form its picture and nothing else, because the headline is always there.
 */
function signUpArtOf(
  { look, art }: Record<string, unknown>,
  mediaOrigin: string | null,
): SignUpArt | undefined {
  if ((look !== 'picture-text' && look !== 'designed') || !isObject(art)) return undefined;
  if (mediaOrigin === null) return undefined;
  const pictureOf = (raw: unknown, size: 'mobile' | 'desktop'): SignUpPicture | undefined => {
    const path = isObject(raw) ? libraryPath(raw.key, raw.url, size) : undefined;
    if (path === undefined) return undefined;
    const set =
      size === 'mobile'
        ? tallSet(mediaOrigin, path, SIDE_SIZES)
        : librarySet(mediaOrigin, path, TOP_SIZES);
    return { src: `${mediaOrigin}${path}`, ...(set === undefined ? {} : { set }) };
  };
  const desktop = pictureOf(art.desktop, 'mobile');
  const phone = pictureOf(art.phone, 'desktop');
  // Only a picture beside its text may say nothing.
  const decorative = art.description === null && look === 'picture-text';
  const alt = decorative ? '' : plainText(art.description, translated(250));
  if (desktop === undefined || alt === undefined) return undefined;
  return { look, desktop, ...(phone === undefined ? {} : { phone }), alt };
}

function signUpOf(
  raw: Record<string, unknown>,
  shared: PopupBase,
  mediaOrigin: string | null,
): PopupSignUp | null {
  const headline = plainText(raw.headline, translated(60));
  const body = optionalText(raw.body, translated(160));
  if (shared.format !== 'modal' || shared.offerText !== undefined) return null;
  if (headline === undefined || body === null || !isObject(raw.signUp)) return null;
  const { benefits: lines } = raw.signUp;
  if (!Array.isArray(lines) || lines.length > MAX_BENEFITS) return null;
  const benefits = lines.map((line) => plainText(line, translated(60)));
  if (!benefits.every((line) => line !== undefined)) return null;
  // The admin's preview opens at once and names neither.
  const { pageNumber, holdoutPercent } = raw.signUp;
  const waits = shared.trigger === 'page-number';
  if (waits && (!inRange(pageNumber, 2, 10) || !inRange(holdoutPercent, 0, 50))) return null;
  const art = signUpArtOf(raw.signUp, mediaOrigin);
  return {
    ...shared,
    format: 'modal',
    signUp: true,
    ...(art === undefined ? {} : { art }),
    headline,
    ...(body === undefined ? {} : { body }),
    benefits,
    pageNumber: waits ? (pageNumber as number) : 1,
    holdoutPercent: waits ? (holdoutPercent as number) : 0,
  };
}

/** A site path of the API's allow-list, or undefined. */
function openedPath(value: unknown): string | undefined {
  const href = sitePath(value);
  return href !== undefined && PATH_ROOTS.has(href.slice(1).split(/[/?]/u)[0] ?? '')
    ? href
    : undefined;
}

function posterOf(
  raw: Record<string, unknown>,
  shared: PopupBase,
  mediaOrigin: string | null,
): PopupPoster | null {
  const design = designOf(raw.picture, mediaOrigin);
  if (raw.format !== 'modal' || design === null) return null;
  const linked = raw.href !== null && raw.href !== undefined;
  const href = openedPath(raw.href);
  if (linked && href === undefined) return null;
  return { ...shared, format: 'modal', design, ...(href === undefined ? {} : { href }) };
}

function cardOf(
  raw: Record<string, unknown>,
  shared: PopupBase,
  mediaOrigin: string | null,
): PopupCard | null {
  const headline = plainText(raw.headline, translated(60));
  const ctaLabel = plainText(raw.ctaLabel, translated(24));
  const eyebrow = optionalText(raw.eyebrow, translated(40));
  const text = optionalText(raw.body, translated(160));
  const href = openedPath(raw.href);
  if (headline === undefined || ctaLabel === undefined || href === undefined) return null;
  if (eyebrow === null || text === null) return null;
  let image: PopupCard['image'];
  if (raw.image !== null && raw.image !== undefined) {
    if (!isObject(raw.image) || typeof raw.image.decorative !== 'boolean') return null;
    const src = imageSrcOf(raw.image, mediaOrigin);
    if (src === undefined) return null;
    const alt = raw.image.decorative ? '' : plainText(raw.image.alt, translated(160));
    if (alt === undefined) return null;
    const set = imageSetOf(raw.image, mediaOrigin, POPUP_IMAGE_SIZES);
    let phone: NonNullable<PopupCard['image']>['phone'];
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
    ...shared,
    ...(eyebrow === undefined ? {} : { eyebrow }),
    headline,
    ...(text === undefined ? {} : { body: text }),
    ctaLabel,
    href,
    // Only a look: any other value, or none from an older API, is the middle.
    ...(raw.format === 'top-bar' && raw.alignment === 'start' ? { alignment: 'start' } : {}),
    ...(image === undefined ? {} : { image }),
  };
}
