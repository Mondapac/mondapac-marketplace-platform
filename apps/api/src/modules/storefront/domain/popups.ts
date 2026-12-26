import { Temporal } from '@mondapac/shared-kernel';
import {
  at,
  closedObject,
  image as checkedImage,
  isRecord,
  list,
  oneOf,
  problem,
  sitePath,
  uuid,
  wholeNumber,
  type Problems,
} from './fields';
import {
  instant,
  parseImage,
  plain,
  statusOf,
  type Parsed,
  type SlideImage,
  type SlideStatus,
  type StateFacts,
} from './slides';
import { parseSignUpOfferFacts, type SignUpOfferFacts } from './sign-up-offer';

// The promotion popup (john, 3 Dec; design promo-popup-design-fa v2): a modal or a top bar the buyer
// site shows by audience, page, device and timing. Content is data: plain text, one internal site
// path, no markup and no URL. All checks push `{ path, code }` onto the problems of the input.

export const POPUP_FORMATS = ['modal', 'top-bar'] as const;
export type PopupFormat = (typeof POPUP_FORMATS)[number];

/**
 * Where the text of a top bar stands: in the middle, or at the start of the line (right in Persian
 * and Arabic, left in English). A modal has one layout, so it is always `center`.
 */
export const POPUP_ALIGNMENTS = ['center', 'start'] as const;
export type PopupAlignment = (typeof POPUP_ALIGNMENTS)[number];

/**
 * What a modal is made of: `card` (texts, a button and maybe a picture) or `picture` (popup upgrade
 * PR 3.7): one designed picture that is the whole popup and, with a path, its link; or `sign-up`
 * (guest sign-up PR 1.1): a title, a text, up to three benefits and the site's own form that makes
 * an account with an emailed code. A top bar is always a `card`. A popup is or is not a sign-up form
 * from its first version on ({@link isStoredSignUp}).
 */
export const POPUP_LAYOUTS = ['card', 'picture', 'sign-up'] as const;
export type PopupLayout = (typeof POPUP_LAYOUTS)[number];

/**
 * The layouts the buyer site cannot show yet, like {@link UNSERVED_PAGE_SCOPES}: a draft may have
 * one, approving and resuming refuse it. None since guest sign-up PR 1.3; a new layout starts here
 * until the site can draw it.
 */
export const UNSERVED_LAYOUTS: readonly PopupLayout[] = [];

/**
 * How a sign-up form looks (guest sign-up PR 1.4): `text`, a picture beside the text, or a designed
 * picture that carries the message. The form itself always stands outside the picture, and every look
 * has the headline, so the site can always fall back to `text`.
 */
export const SIGN_UP_LOOKS = ['text', 'picture-text', 'designed'] as const;
export type SignUpLook = (typeof SIGN_UP_LOOKS)[number];
/** The languages that may have pictures of their own, beside the main ones: the content is bounded. */
export const MAX_ART_LANGUAGES = 8;
/** The database's bound of a stored sign-up form (`popup_versions_content_check`), in bytes. */
export const CONTENT_BYTES_MAX = 8192;

/** The lines of a sign-up form that say what an account is good for. */
export const MAX_BENEFITS = 3;
export const BENEFIT_MAX = 60;
/** The share of guests, in per cent, that never sees a sign-up form, to compare with: half at most. */
export const HOLDOUT_MAX = 50;
/** The page of a visit a sign-up form may open on first: never the first one. */
export const PAGE_NUMBER_MIN = 2;
export const PAGE_NUMBER_MAX = 10;

export const HEADLINE_MAX = 60;
export const BODY_MAX = 160;
export const CTA_MAX = 24;
export const EYEBROW_MAX = 40;
/** The description of a picture-only popup: the words on the picture, as text. */
export const DESCRIPTION_MAX = 250;
export const NAME_MAX = 80;
export const MAX_PAGES = 10;
export const MAX_AREAS = 20;
/** A popup runs for at most 90 days: 2160 hours, in absolute time (no daylight-saving drift). */
export const MAX_WINDOW_HOURS = 90 * 24;
/**
 * The stored end of a popup without one, which only a sign-up form may have: a fixed moment and not
 * null, so an older release can still read, sort and compare the row. It is never shown as a date.
 */
export const NO_END = Temporal.Instant.from('9999-12-31T00:00:00Z');
export const hasNoEnd = (endsAt: Temporal.Instant): boolean =>
  Temporal.Instant.compare(endsAt, NO_END) === 0;
export const MAX_VERSIONS_PER_POPUP = 100;
export const PRIORITY_MIN = 1;
export const PRIORITY_MAX = 100;
export const DEFAULT_PRIORITY = 50;

/**
 * The first path segments a button may open: the buyer site's public pages. A list in code, so a
 * popup cannot send a buyer anywhere else (the path is also a plain site path: one slash, no
 * scheme, no `//`, no `..`).
 */
export const CTA_PATH_ROOTS: readonly string[] = [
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
];

export function ctaPathAllowed(value: string): boolean {
  if (!sitePath(value)) return false;
  const root = value.slice(1).split(/[/?]/u)[0] ?? '';
  return CTA_PATH_ROOTS.includes(root);
}

/**
 * The popup's picture: a key of the buyer app's ready-made ones or a picture of the slide image
 * library. `phone`: the picture phones show instead (popup upgrade PR 3.3), named the same way; it
 * shows the same thing, so the description of the main one serves both. null: phones show the main one.
 */
export interface PopupImage extends SlideImage {
  readonly phone: { readonly ref: string } | null;
}

/** The designed picture that is a whole popup. Both pictures are uploads of the slide image library. */
export interface PopupPicture {
  /** From square to 4:3; one that was uploaded as a popup picture. */
  readonly desktop: { readonly ref: string };
  /** The tall 4:5 picture phones show instead; null: they show the desktop one, smaller. */
  readonly phone: { readonly ref: string } | null;
  /** The words on the picture: the name of the dialog and what a screen reader reads. */
  readonly description: string;
  /** What the picture opens, a site path of {@link CTA_PATH_ROOTS}; null: it is no link. */
  readonly linkPath: string | null;
}

/** The pictures of a sign-up form in one language, uploads of the slide image library. */
export interface SignUpPictures {
  /** The tall 4:5 one, beside the form on a wide window. */
  readonly desktop: { readonly ref: string };
  /** The wide 8:3 one, above the form on a phone; null: phones see the text look. */
  readonly phone: { readonly ref: string } | null;
  /** The words and message of the picture; null: decorative, with no words on it (`picture-text`). */
  readonly description: string | null;
}

/** The main pictures are for the Market's default language (see {@link signUpPicturesFor}). */
export interface SignUpArt extends SignUpPictures {
  readonly byLanguage: Readonly<Record<string, SignUpPictures>>;
}

/**
 * With the `card` layout `headline`, `ctaLabel` and `ctaPath` are always there and `picture` is
 * null; with `picture` it is the other way round, and `eyebrow`, `body` and `image` are null too. A
 * `sign-up` has a `headline`, maybe a `body`, `benefits` and an `offer`, and nothing else but
 * `dismissLabel`: its button and its small print are the site's own.
 */
export interface PopupContent {
  /** Left out of stored content while it is `card`. */
  readonly layout: PopupLayout;
  readonly eyebrow: string | null;
  readonly headline: string | null;
  readonly body: string | null;
  /** Of a sign-up form, left out of stored content while it is `text`; null for every other popup. */
  readonly look: SignUpLook | null;
  /** The pictures of a sign-up form, always there but with the `text` look; null else. */
  readonly art: SignUpArt | null;
  /** Of a sign-up form, at most {@link MAX_BENEFITS}; empty and left out of stored content else. */
  readonly benefits: readonly string[];
  readonly ctaLabel: string | null;
  /** A site path of {@link CTA_PATH_ROOTS}. */
  readonly ctaPath: string | null;
  /** The "No thanks" text; null: the buyer app's own wording. */
  readonly dismissLabel: string | null;
  readonly image: PopupImage | null;
  readonly picture: PopupPicture | null;
  /** The offer the popup advertises: its terms line is built from the offer itself; null: none. */
  readonly offer: PopupOfferRef | null;
  /**
   * Of a sign-up form with an offer, which is always the first-order discount: the discount it was
   * saved with. Written by the server ({@link withOfferFacts}) and refused from a client; null else.
   */
  readonly offerFacts: SignUpOfferFacts | null;
  /** Of a top bar; left out of stored content while it is `center`. */
  readonly alignment: PopupAlignment;
}

/**
 * The Market's first-order discount, one platform promotion by id, or one product on special: the
 * same refs a slide follows (`SlideOfferRef`), so both are read from one source.
 */
export type PopupOfferRef =
  | { readonly kind: 'first-order' }
  | { readonly kind: 'promotion'; readonly id: string }
  | { readonly kind: 'product-special'; readonly productId: string };

/** A language code as the buyer site sends it. */
const LANGUAGE = /^[a-z]{2,3}$/u;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function parseOffer(problems: Problems, path: string, value: unknown): PopupOfferRef | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    problem(problems, path, 'type');
    return null;
  }
  if (value.kind === 'first-order') {
    if (!closedObject(problems, path, value, ['kind'])) return null;
    return { kind: 'first-order' };
  }
  if (value.kind === 'promotion') {
    if (!closedObject(problems, path, value, ['kind', 'id'])) return null;
    if (typeof value.id !== 'string' || !UUID.test(value.id)) {
      problem(problems, at(path, 'id'), 'format');
      return null;
    }
    return { kind: 'promotion', id: value.id };
  }
  if (value.kind === 'product-special') {
    if (!closedObject(problems, path, value, ['kind', 'productId'])) return null;
    if (typeof value.productId !== 'string' || !UUID.test(value.productId)) {
      problem(problems, at(path, 'productId'), 'format');
      return null;
    }
    return { kind: 'product-special', productId: value.productId };
  }
  problem(problems, at(path, 'kind'), 'value');
  return null;
}

export const DEVICES = ['all', 'desktop', 'mobile'] as const;
export type PopupDevices = (typeof DEVICES)[number];
/** `guests` (nobody signed in; the browser decides) is for a sign-up form, and the only one it has. */
export const AUDIENCES = ['everyone', 'guests'] as const;
export type PopupAudience = (typeof AUDIENCES)[number];
/** The page kinds a popup may be aimed at. Cart, checkout, sign-in, account, legal pages are not here, ever. */
export const PAGE_SCOPES = ['all', 'home', 'category', 'product', 'seller', 'landing'] as const;
export type PopupPageScope = (typeof PAGE_SCOPES)[number];

/**
 * The page scopes the buyer site cannot show a popup on yet (popup upgrade Y5): a draft may name
 * them; approving and resuming refuse them. None since popup upgrade PR 4.1: the site asks for the
 * popups of every scope. A new scope starts here until the site asks for it.
 */
export const UNSERVED_PAGE_SCOPES: readonly PopupPageScope[] = [];
/** A ServiceArea code, as `sellers` takes one: an area has no other id. */
const AREA_CODE = /^[a-z0-9][a-z0-9-]{0,63}$/u;

export interface PopupPage {
  readonly scope: PopupPageScope;
  readonly scopeId: string | null;
  readonly includeSubcategories: boolean;
}

export interface PopupTargeting {
  readonly audience: PopupAudience;
  readonly devices: PopupDevices;
  /** Delivery areas (ServiceArea codes); empty: every area. */
  readonly areas: readonly string[];
  readonly pages: readonly PopupPage[];
  /**
   * Of a sign-up form: the per cent of guests (0 to {@link HOLDOUT_MAX}) that does not see it, so its
   * effect can be measured; never used for a price or to aim anything. Null for every other popup.
   */
  readonly holdoutPercent: number | null;
}

/** `page-number` is for a sign-up form, and the only one it has. */
export const TRIGGERS = ['delay', 'scroll', 'second-page', 'exit-intent', 'page-number'] as const;
export type PopupTrigger = (typeof TRIGGERS)[number];

export interface PopupTiming {
  readonly trigger: PopupTrigger;
  /** Seconds after the page is ready; only for the `delay` and `page-number` triggers (0 to 60). */
  readonly delaySeconds: number;
  /** Of `page-number`: from which page of the visit on ({@link PAGE_NUMBER_MIN} to 10); null else. */
  readonly pageNumber: number | null;
  /** Days a closed popup rests (1 to 30); null: never shown again after it is closed. */
  readonly restDays: number | null;
  /** Most times one buyer's browser may be shown this popup in its life (1 to 10). */
  readonly maxViews: number;
}

export interface PopupWindow {
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
}

export interface PopupDraftInput extends PopupWindow {
  readonly internalName: string;
  readonly format: PopupFormat;
  readonly content: PopupContent;
  readonly targeting: PopupTargeting;
  readonly timing: PopupTiming;
  readonly priority: number;
  /**
   * The popup ends when its offer does: approval fixes the end ({@link offerEndAt}) and `endsAt` is
   * only what the editor expected. Never without an offer that can end.
   */
  readonly endsWithOffer: boolean;
}

/**
 * The end of a popup that ends with its offer: the offer's end, and never later than the longest
 * window. An offer with no end of its own gives the longest window.
 */
export function offerEndAt(
  startsAt: Temporal.Instant,
  offerEndsAt: Temporal.Instant | null,
): Temporal.Instant {
  const latest = startsAt.add({ hours: MAX_WINDOW_HOURS });
  return offerEndsAt !== null && Temporal.Instant.compare(offerEndsAt, latest) < 0
    ? offerEndsAt
    : latest;
}

function parsePopupImage(problems: Problems, path: string, value: unknown): PopupImage | null {
  if (!isRecord(value)) {
    problem(problems, path, 'type');
    return null;
  }
  const before = problems.length;
  const { phone: phoneValue = null, ...main } = value;
  const parsed = parseImage(problems, path, main);
  let phone: PopupImage['phone'] = null;
  if (phoneValue !== null) {
    // The main picture's description serves both.
    phone = parseRef(problems, at(path, 'phone'), phoneValue);
  }
  return problems.length > before || parsed === null ? null : { ...parsed, phone };
}

/**
 * A picture a content names, with its field; `shape`: it must be a library upload that has it
 * (`wide`: one uploaded as a wide picture alone, because every other upload has a wide cut too).
 */
export interface NamedPicture {
  readonly path: string;
  readonly ref: string;
  readonly shape: 'popup' | 'mobile' | 'wide' | null;
}

/** The pictures of a sign-up form in every language, each with its place in the content. */
const artPictures = (art: SignUpArt): readonly (readonly [string, SignUpPictures])[] => [
  ['content.art', art],
  ...Object.entries(art.byLanguage).map(
    ([language, pictures]) => [`content.art.byLanguage.${language}`, pictures] as const,
  ),
];

/** The descriptions of a sign-up form's pictures by their field, in every language. */
export const artDescriptions = (art: SignUpArt): Readonly<Record<string, string | null>> =>
  Object.fromEntries(
    artPictures(art).map(([path, { description }]) => [`${path}.description`, description]),
  );

/**
 * The pictures of a sign-up form a buyer of this language sees; null: the text look. `language` null:
 * the default one. Words on a picture are not translated, so another language has its own pictures or
 * none; only a decorative picture, which has no words, serves every language.
 */
export function signUpPicturesFor(
  { look, art }: Pick<PopupContent, 'look' | 'art'>,
  language: string | null,
): SignUpPictures | null {
  if (art === null || look === null || look === 'text') return null;
  if (language === null) return art;
  if (Object.hasOwn(art.byLanguage, language)) return art.byLanguage[language] ?? null;
  return art.description === null ? art : null;
}

/** The pictures a content names, of any layout: the main ones, for phones and of each language. */
export function picturesOf({ image, picture, art }: PopupContent): readonly NamedPicture[] {
  const named: NamedPicture[] = [];
  if (image !== null) {
    named.push({ path: 'content.image.ref', ref: image.ref, shape: null });
    if (image.phone !== null) {
      named.push({ path: 'content.image.phone.ref', ref: image.phone.ref, shape: null });
    }
  }
  if (picture !== null) {
    named.push({ path: 'content.picture.desktop.ref', ref: picture.desktop.ref, shape: 'popup' });
    if (picture.phone !== null) {
      named.push({ path: 'content.picture.phone.ref', ref: picture.phone.ref, shape: 'mobile' });
    }
  }
  if (art !== null) {
    for (const [path, { desktop, phone }] of artPictures(art)) {
      named.push({ path: `${path}.desktop.ref`, ref: desktop.ref, shape: 'mobile' });
      if (phone !== null) {
        named.push({ path: `${path}.phone.ref`, ref: phone.ref, shape: 'wide' });
      }
    }
  }
  return named;
}

/** A picture named by its ref alone; its description is a field of its own. */
function parseRef(
  problems: Problems,
  path: string,
  value: unknown,
): { readonly ref: string } | null {
  if (!closedObject(problems, path, value, ['ref'])) return null;
  // The shared check of a picture wants a description.
  const checked = checkedImage(problems, path, { ref: value.ref, alt: 'x' });
  return checked === null ? null : { ref: checked.ref };
}

function parsePath(problems: Problems, path: string, value: unknown): string | null {
  if (typeof value !== 'string') {
    problem(problems, path, value === undefined ? 'required' : 'type');
    return null;
  }
  if (!ctaPathAllowed(value)) {
    problem(problems, path, 'path');
    return null;
  }
  return value;
}

function parsePicture(problems: Problems, path: string, value: unknown): PopupPicture | null {
  if (value === undefined || value === null) {
    problem(problems, path, 'required');
    return null;
  }
  if (!closedObject(problems, path, value, ['desktop', 'phone', 'description', 'linkPath'])) {
    return null;
  }
  const before = problems.length;
  let desktop: PopupPicture['desktop'] | null = null;
  if (value.desktop === undefined || value.desktop === null) {
    problem(problems, at(path, 'desktop'), 'required');
  } else {
    desktop = parseRef(problems, at(path, 'desktop'), value.desktop);
  }
  const phone =
    value.phone === undefined || value.phone === null
      ? null
      : parseRef(problems, at(path, 'phone'), value.phone);
  const description = plain(
    problems,
    at(path, 'description'),
    value.description,
    DESCRIPTION_MAX,
    false,
  );
  const linkPath =
    value.linkPath === undefined || value.linkPath === null
      ? null
      : parsePath(problems, at(path, 'linkPath'), value.linkPath);
  if (problems.length > before || desktop === null || description === null) return null;
  return { desktop, phone, description, linkPath };
}

/** The fields of a `card` that a picture-only popup does not have. */
const CARD_FIELDS = ['eyebrow', 'headline', 'body', 'ctaLabel', 'ctaPath', 'image'] as const;

/** The fields a sign-up form does not have: its button, small print and pages are the site's own. */
const NOT_SIGN_UP = ['eyebrow', 'ctaLabel', 'ctaPath', 'image', 'picture'] as const;

function parseBenefits(problems: Problems, path: string, value: unknown): string[] | null {
  if (value === undefined) return [];
  const seen = new Set<string>();
  return list(problems, path, value, 0, MAX_BENEFITS, (itemPath, entry) => {
    const text = plain(problems, itemPath, entry, BENEFIT_MAX, false);
    if (text !== null && seen.has(text)) {
      problem(problems, itemPath, 'duplicate');
      return null;
    }
    if (text !== null) seen.add(text);
    return text;
  });
}

/** The pictures of one language; only a `picture-text` one may be decorative (description null). */
function parseSignUpPictures(
  problems: Problems,
  path: string,
  value: Record<string, unknown>,
  look: SignUpLook,
): SignUpPictures | null {
  let desktop: SignUpPictures['desktop'] | null = null;
  if (value.desktop === undefined || value.desktop === null) {
    problem(problems, at(path, 'desktop'), 'required');
  } else {
    desktop = parseRef(problems, at(path, 'desktop'), value.desktop);
  }
  // Both must be named: "phones see the text" and "it has no words" are said, never forgotten.
  if (value.phone === undefined) problem(problems, at(path, 'phone'), 'required');
  const phone = value.phone == null ? null : parseRef(problems, at(path, 'phone'), value.phone);
  const decorative = value.description === null && look === 'picture-text';
  const description = decorative
    ? null
    : plain(
        problems,
        at(path, 'description'),
        value.description ?? undefined,
        DESCRIPTION_MAX,
        false,
      );
  return desktop === null ? null : { desktop, phone, description };
}

const ART_FIELDS = ['desktop', 'phone', 'description'] as const;

function parseArt(
  problems: Problems,
  path: string,
  value: unknown,
  look: SignUpLook,
): SignUpArt | null {
  if (value === undefined || value === null) {
    if (look !== 'text') problem(problems, path, 'required');
    return null;
  }
  if (look === 'text') {
    problem(problems, path, 'not-allowed-here');
    return null;
  }
  if (!closedObject(problems, path, value, [...ART_FIELDS, 'byLanguage'])) return null;
  const main = parseSignUpPictures(problems, path, value, look);
  const byLanguage: Record<string, SignUpPictures> = {};
  const languages = value.byLanguage ?? {};
  const languagesPath = at(path, 'byLanguage');
  if (!isRecord(languages)) {
    problem(problems, languagesPath, 'type');
    return null;
  }
  const codes = Object.keys(languages);
  if (codes.length > MAX_ART_LANGUAGES || !codes.every((code) => LANGUAGE.test(code))) {
    problem(problems, languagesPath, codes.length > MAX_ART_LANGUAGES ? 'count' : 'format');
    return null;
  }
  for (const code of codes.sort()) {
    const entry = languages[code];
    const entryPath = at(languagesPath, code);
    if (!closedObject(problems, entryPath, entry, ART_FIELDS)) continue;
    const pictures = parseSignUpPictures(problems, entryPath, entry, look);
    if (pictures !== null) byLanguage[code] = pictures;
  }
  return main === null ? null : { ...main, byLanguage };
}

/** The bytes PostgreSQL counts for this value as `jsonb::text`: a space after each `:` and `,`. */
export function jsonbBytes(value: unknown): number {
  if (Array.isArray(value)) {
    const inner = value.reduce<number>((sum, each) => sum + jsonbBytes(each), 0);
    return 2 + inner + 2 * Math.max(0, value.length - 1);
  }
  if (isRecord(value)) {
    const entries = Object.entries(value);
    const inner = entries.reduce(
      (sum, [key, each]) => sum + jsonbBytes(key) + 2 + jsonbBytes(each),
      0,
    );
    return 2 + inner + 2 * Math.max(0, entries.length - 1);
  }
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/** `stored`: a row of our own, which alone has the facts the server wrote (`offerFacts`). */
function parseContent(
  problems: Problems,
  path: string,
  value: unknown,
  stored = false,
): PopupContent | null {
  const before = problems.length;
  if (
    !closedObject(problems, path, value, [
      'layout',
      'eyebrow',
      'headline',
      'body',
      'look',
      'art',
      'benefits',
      'ctaLabel',
      'ctaPath',
      'dismissLabel',
      'image',
      'picture',
      'offer',
      'alignment',
      ...(stored ? ['offerFacts'] : []),
    ])
  ) {
    return null;
  }
  const layout = oneOf(problems, at(path, 'layout'), value.layout ?? 'card', POPUP_LAYOUTS);
  if (layout === null) return null;
  if (layout === 'sign-up') {
    for (const field of NOT_SIGN_UP) {
      if (value[field] !== undefined && value[field] !== null) {
        problem(problems, at(path, field), 'not-allowed-here');
      }
    }
    if (value.alignment !== undefined && value.alignment !== 'center') {
      problem(problems, at(path, 'alignment'), 'not-allowed-here');
    }
    const headline = plain(problems, at(path, 'headline'), value.headline, HEADLINE_MAX, false);
    const body = plain(problems, at(path, 'body'), value.body, BODY_MAX, true);
    const benefits = parseBenefits(problems, at(path, 'benefits'), value.benefits);
    const label = plain(problems, at(path, 'dismissLabel'), value.dismissLabel, CTA_MAX, true);
    const look = oneOf(problems, at(path, 'look'), value.look ?? 'text', SIGN_UP_LOOKS);
    const art = look === null ? null : parseArt(problems, at(path, 'art'), value.art, look);
    const offer = parseOffer(problems, at(path, 'offer'), value.offer);
    // The only discount of somebody who makes an account: any other is for everyone, or not for them.
    if (offer !== null && offer.kind !== 'first-order') {
      problem(problems, at(path, 'offer'), 'not-allowed-here');
    }
    const factsPath = at(path, 'offerFacts');
    let offerFacts: SignUpOfferFacts | null = null;
    if (stored && value.offerFacts !== undefined) {
      offerFacts = parseSignUpOfferFacts(problems, factsPath, value.offerFacts);
    }
    if (stored && (offer === null) !== (offerFacts === null)) {
      problem(problems, factsPath, offer === null ? 'not-allowed-here' : 'required');
    }
    if (problems.length > before || headline === null || benefits === null) return null;
    return {
      layout,
      look,
      art,
      eyebrow: null,
      headline,
      body,
      benefits,
      ctaLabel: null,
      ctaPath: null,
      dismissLabel: label,
      image: null,
      picture: null,
      offer,
      offerFacts,
      alignment: 'center',
    };
  }
  for (const field of ['look', 'art', 'offerFacts'] as const) {
    if (value[field] !== undefined && value[field] !== null) {
      problem(problems, at(path, field), 'not-allowed-here');
    }
  }
  // An empty list is what the read of every other popup answers, so it may come back.
  if (
    value.benefits !== undefined &&
    !(Array.isArray(value.benefits) && value.benefits.length === 0)
  ) {
    problem(problems, at(path, 'benefits'), 'not-allowed-here');
  }
  const dismissLabel = plain(problems, at(path, 'dismissLabel'), value.dismissLabel, CTA_MAX, true);
  const offer = parseOffer(problems, at(path, 'offer'), value.offer);
  const alignment = oneOf(
    problems,
    at(path, 'alignment'),
    value.alignment ?? 'center',
    POPUP_ALIGNMENTS,
  );
  if (layout === 'picture') {
    for (const field of CARD_FIELDS) {
      if (value[field] !== undefined && value[field] !== null) {
        problem(problems, at(path, field), 'not-allowed-here');
      }
    }
    const picture = parsePicture(problems, at(path, 'picture'), value.picture);
    if (problems.length > before || picture === null || alignment === null) return null;
    return {
      layout,
      eyebrow: null,
      headline: null,
      body: null,
      look: null,
      art: null,
      benefits: [],
      ctaLabel: null,
      ctaPath: null,
      dismissLabel,
      image: null,
      picture,
      offer,
      offerFacts: null,
      alignment,
    };
  }
  if (value.picture !== undefined && value.picture !== null) {
    problem(problems, at(path, 'picture'), 'not-allowed-here');
  }
  const eyebrow = plain(problems, at(path, 'eyebrow'), value.eyebrow, EYEBROW_MAX, true);
  const headline = plain(problems, at(path, 'headline'), value.headline, HEADLINE_MAX, false);
  const body = plain(problems, at(path, 'body'), value.body, BODY_MAX, true);
  const ctaLabel = plain(problems, at(path, 'ctaLabel'), value.ctaLabel, CTA_MAX, false);
  const ctaPath = parsePath(problems, at(path, 'ctaPath'), value.ctaPath);
  const image =
    value.image === undefined || value.image === null
      ? null
      : parsePopupImage(problems, at(path, 'image'), value.image);
  if (
    problems.length > before ||
    headline === null ||
    ctaLabel === null ||
    ctaPath === null ||
    alignment === null
  ) {
    return null;
  }
  return {
    layout,
    eyebrow,
    headline,
    body,
    look: null,
    art: null,
    benefits: [],
    ctaLabel,
    ctaPath,
    dismissLabel,
    image,
    picture: null,
    offer,
    offerFacts: null,
    alignment,
  };
}

function parsePages(problems: Problems, path: string, value: unknown): PopupPage[] | null {
  const seen = new Set<string>();
  return list(problems, path, value, 1, MAX_PAGES, (itemPath, entry) => {
    const before = problems.length;
    if (!closedObject(problems, itemPath, entry, ['scope', 'scopeId', 'includeSubcategories'])) {
      return null;
    }
    const scope = oneOf(problems, at(itemPath, 'scope'), entry.scope, PAGE_SCOPES);
    let scopeId: string | null = null;
    if (scope === 'seller' || scope === 'landing') {
      scopeId = uuid(problems, at(itemPath, 'scopeId'), entry.scopeId)?.toLowerCase() ?? null;
    } else if (scope === 'category' || scope === 'product') {
      if (entry.scopeId !== undefined && entry.scopeId !== null) {
        scopeId = uuid(problems, at(itemPath, 'scopeId'), entry.scopeId)?.toLowerCase() ?? null;
      }
    } else if (entry.scopeId !== undefined && entry.scopeId !== null) {
      problem(problems, at(itemPath, 'scopeId'), 'not-allowed');
    }
    const includeSubcategories = entry.includeSubcategories ?? false;
    if (typeof includeSubcategories !== 'boolean') {
      problem(problems, at(itemPath, 'includeSubcategories'), 'type');
    } else if (includeSubcategories && (scope !== 'category' || scopeId === null)) {
      problem(problems, at(itemPath, 'includeSubcategories'), 'not-allowed');
    }
    const key = `${scope}|${scopeId}`;
    if (seen.has(key)) problem(problems, itemPath, 'duplicate');
    seen.add(key);
    if (problems.length > before || scope === null || typeof includeSubcategories !== 'boolean') {
      return null;
    }
    return { scope, scopeId, includeSubcategories };
  });
}

function areaCode(problems: Problems, path: string, value: unknown): string | null {
  if (typeof value === 'string' && AREA_CODE.test(value)) return value;
  problem(problems, path, typeof value === 'string' ? 'format' : 'type');
  return null;
}

function parseTargeting(problems: Problems, path: string, value: unknown): PopupTargeting | null {
  const before = problems.length;
  if (
    !closedObject(problems, path, value, [
      'audience',
      'devices',
      'areas',
      'pages',
      'holdoutPercent',
    ])
  ) {
    return null;
  }
  const audience = oneOf(problems, at(path, 'audience'), value.audience ?? 'everyone', AUDIENCES);
  let holdoutPercent: number | null = null;
  if (audience === 'guests') {
    holdoutPercent = wholeNumber(
      problems,
      at(path, 'holdoutPercent'),
      value.holdoutPercent ?? HOLDOUT_MAX,
      0,
      HOLDOUT_MAX,
    );
  } else if (value.holdoutPercent !== undefined && value.holdoutPercent !== null) {
    problem(problems, at(path, 'holdoutPercent'), 'not-allowed-here');
  }
  const devices = oneOf(problems, at(path, 'devices'), value.devices ?? 'all', DEVICES);
  const seenAreas = new Set<string>();
  const areas =
    value.areas === undefined
      ? []
      : list(problems, at(path, 'areas'), value.areas, 0, MAX_AREAS, (itemPath, entry) => {
          const code = areaCode(problems, itemPath, entry);
          if (code === null) return null;
          if (seenAreas.has(code)) {
            problem(problems, itemPath, 'duplicate');
            return null;
          }
          seenAreas.add(code);
          return code;
        });
  const pages = parsePages(problems, at(path, 'pages'), value.pages);
  if (
    problems.length > before ||
    audience === null ||
    devices === null ||
    areas === null ||
    pages === null
  ) {
    return null;
  }
  return { audience, devices, areas, pages, holdoutPercent };
}

function parseTiming(problems: Problems, path: string, value: unknown): PopupTiming | null {
  const before = problems.length;
  if (
    !closedObject(problems, path, value, [
      'trigger',
      'delaySeconds',
      'pageNumber',
      'restDays',
      'maxViews',
    ])
  ) {
    return null;
  }
  const trigger = oneOf(problems, at(path, 'trigger'), value.trigger ?? 'delay', TRIGGERS);
  let delaySeconds = 0;
  if (value.delaySeconds !== undefined) {
    const checked = wholeNumber(problems, at(path, 'delaySeconds'), value.delaySeconds, 0, 60);
    if (checked !== null) delaySeconds = checked;
    if (trigger !== null && !waits(trigger)) {
      problem(problems, at(path, 'delaySeconds'), 'not-allowed');
    }
  } else if (trigger === 'delay') {
    delaySeconds = 8;
  } else if (trigger === 'page-number') {
    delaySeconds = 5;
  }
  let pageNumber: number | null = null;
  if (trigger === 'page-number') {
    pageNumber = wholeNumber(
      problems,
      at(path, 'pageNumber'),
      value.pageNumber ?? 3,
      PAGE_NUMBER_MIN,
      PAGE_NUMBER_MAX,
    );
  } else if (value.pageNumber !== undefined && value.pageNumber !== null) {
    problem(problems, at(path, 'pageNumber'), 'not-allowed');
  }
  let restDays: number | null = 7;
  if (value.restDays === null) restDays = null;
  else if (value.restDays !== undefined) {
    const checked = wholeNumber(problems, at(path, 'restDays'), value.restDays, 1, 30);
    if (checked !== null) restDays = checked;
  }
  const maxViews =
    value.maxViews === undefined
      ? 3
      : wholeNumber(problems, at(path, 'maxViews'), value.maxViews, 1, 10);
  if (problems.length > before || trigger === null || maxViews === null) return null;
  return { trigger, delaySeconds, pageNumber, restDays, maxViews };
}

/** Whether a popup with this trigger waits some seconds after the page is ready. */
const waits = (trigger: PopupTrigger): boolean => trigger === 'delay' || trigger === 'page-number';

/**
 * The 90-day rule: the end is after the start and at most 2160 hours later, or there is none
 * ({@link NO_END}; only a sign-up form gets that far, see `parseDraft`).
 */
export function windowProblems(window: PopupWindow): Problems {
  const problems: Problems = [];
  if (Temporal.Instant.compare(window.endsAt, window.startsAt) <= 0) {
    problem(problems, 'endsAt', 'before-start');
  } else if (
    !hasNoEnd(window.endsAt) &&
    Temporal.Instant.compare(window.endsAt, window.startsAt.add({ hours: MAX_WINDOW_HOURS })) > 0
  ) {
    problem(problems, 'endsAt', 'too-long');
  }
  return problems;
}

const DRAFT_FIELDS = [
  'internalName',
  'format',
  'content',
  'targeting',
  'timing',
  'priority',
  'startsAt',
  'endsAt',
  'noEnd',
  'endsWithOffer',
] as const;

/**
 * The end a body asks for: `endsAt`, or none with `noEnd: true`, which only a sign-up form may have.
 * The stored moment of "no end" is not one a client may send.
 */
function parseEnd(
  problems: Problems,
  body: Record<string, unknown>,
  signUp: boolean,
): Temporal.Instant | null {
  const { noEnd = false, endsAt } = body;
  if (typeof noEnd !== 'boolean') {
    problem(problems, 'noEnd', 'type');
    return null;
  }
  if (!noEnd) {
    const end = instant(problems, 'endsAt', endsAt);
    if (end === null || !hasNoEnd(end)) return end;
    problem(problems, 'endsAt', 'too-long');
    return null;
  }
  if (!signUp) problem(problems, 'noEnd', 'not-allowed-here');
  if (endsAt !== undefined && endsAt !== null) problem(problems, 'endsAt', 'not-allowed');
  return NO_END;
}

/**
 * A sign-up form is for guests and opens on a page number; no other popup is or does. A change names
 * what it could otherwise put back unseen (`change`), as it names the offer.
 */
function signUpProblems(
  problems: Problems,
  body: Record<string, unknown>,
  signUp: boolean,
  { targeting, timing }: { targeting: PopupTargeting | null; timing: PopupTiming | null },
  change: boolean,
): void {
  if (targeting !== null && (targeting.audience === 'guests') !== signUp) {
    problem(problems, 'targeting.audience', 'not-allowed-here');
  }
  if (timing !== null && (timing.trigger === 'page-number') !== signUp) {
    problem(problems, 'timing.trigger', 'not-allowed-here');
  }
  if (!signUp || !change) return;
  const named: readonly (readonly [string, string])[] = [
    ['content', 'benefits'],
    ['content', 'look'],
    ['content', 'art'],
    ['targeting', 'holdoutPercent'],
    ['timing', 'pageNumber'],
    ['timing', 'delaySeconds'],
  ];
  for (const [part, field] of named) {
    const value = body[part];
    if (isRecord(value) && value[field] === undefined) {
      problem(problems, `${part}.${field}`, 'required');
    }
  }
  const art = isRecord(body.content) ? body.content.art : null;
  if (isRecord(art) && art.byLanguage === undefined) {
    problem(problems, 'content.art.byLanguage', 'required');
  }
}

/**
 * `endsWithOffer` of a body. A change of a draft with an offer must name it, as it names the offer:
 * an older form that never read it would silently turn it off. The first-order discount has no end.
 */
function parseEndsWithOffer(
  problems: Problems,
  body: Record<string, unknown>,
  change: boolean,
): boolean {
  const offer = isRecord(body.content) ? (body.content.offer ?? null) : null;
  const value = body.endsWithOffer;
  if (value === undefined) {
    if (change && offer !== null) problem(problems, 'endsWithOffer', 'required');
    return false;
  }
  if (typeof value !== 'boolean') {
    problem(problems, 'endsWithOffer', 'type');
    return false;
  }
  if (value && (offer === null || (isRecord(offer) && offer.kind === 'first-order'))) {
    problem(problems, 'endsWithOffer', 'not-allowed');
  }
  return value;
}

/** A body of create (`format` is chosen here) or of a draft change (`format` is the popup's own). */
export function parseDraft(
  body: unknown,
  fixedFormat: PopupFormat | null,
): Parsed<PopupDraftInput> {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, DRAFT_FIELDS)) return { ok: false, problems };
  const internalName = plain(problems, 'internalName', body.internalName, NAME_MAX, false);
  const format =
    fixedFormat === null
      ? oneOf(problems, 'format', body.format, POPUP_FORMATS)
      : oneOf(problems, 'format', body.format ?? fixedFormat, [fixedFormat]);
  const content = parseContent(problems, 'content', body.content);
  // A draft change replaces the whole draft, so an absent `offer` would silently unlink the offer
  // an older client never read. The change must say it: null is "no offer" (create may leave it out).
  if (fixedFormat !== null && isRecord(body.content) && body.content.offer === undefined) {
    problem(problems, 'content.offer', 'required');
  }
  // The same for a top bar's alignment: a change that does not name it would put it back to center.
  if (format === 'top-bar' && fixedFormat !== null && isRecord(body.content)) {
    if (body.content.alignment === undefined) problem(problems, 'content.alignment', 'required');
  }
  // And for the phone picture: a change from a form that never read it would take it away.
  if (fixedFormat !== null && isRecord(body.content) && isRecord(body.content.image)) {
    if (body.content.image.phone === undefined) {
      problem(problems, 'content.image.phone', 'required');
    }
  }
  // The same for what a picture-only popup may go without. A form that knows cards only cannot
  // replace one unseen: it has no headline to send.
  if (fixedFormat !== null && isRecord(body.content) && isRecord(body.content.picture)) {
    for (const field of ['phone', 'linkPath']) {
      if (body.content.picture[field] === undefined) {
        problem(problems, `content.picture.${field}`, 'required');
      }
    }
  }
  if (content !== null && isTooLarge(content)) problem(problems, 'content.art', 'too-large');
  if (format === 'top-bar' && content !== null && content.layout !== 'card') {
    problem(problems, 'content.layout', 'not-allowed-here');
  }
  if (format === 'modal' && content !== null && content.alignment !== 'center') {
    problem(problems, 'content.alignment', 'not-allowed-here');
  }
  const targeting = parseTargeting(problems, 'targeting', body.targeting);
  const timing = parseTiming(problems, 'timing', body.timing ?? {});
  const priority =
    body.priority === undefined
      ? DEFAULT_PRIORITY
      : wholeNumber(problems, 'priority', body.priority, PRIORITY_MIN, PRIORITY_MAX);
  const startsAt = instant(problems, 'startsAt', body.startsAt);
  const signUp = isRecord(body.content) && body.content.layout === 'sign-up';
  const endsAt = parseEnd(problems, body, signUp);
  if (startsAt !== null && endsAt !== null) {
    for (const entry of windowProblems({ startsAt, endsAt })) problems.push(entry);
  }
  const endsWithOffer = parseEndsWithOffer(problems, body, fixedFormat !== null);
  signUpProblems(problems, body, signUp, { targeting, timing }, fixedFormat !== null);
  // The exit-intent trigger needs a pointer leaving the window, so it is for desktops only.
  if (timing?.trigger === 'exit-intent' && targeting?.devices === 'mobile') {
    problem(problems, 'timing.trigger', 'desktop-only');
  }
  // A top bar is not interrupting: it shows on load, and has no exit-intent form.
  if (format === 'top-bar' && timing !== null && timing.trigger === 'exit-intent') {
    problem(problems, 'timing.trigger', 'not-allowed-here');
  }
  if (
    problems.length > 0 ||
    internalName === null ||
    format === null ||
    content === null ||
    targeting === null ||
    timing === null ||
    priority === null ||
    startsAt === null ||
    endsAt === null
  ) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    value: {
      internalName,
      format,
      content,
      targeting,
      timing,
      priority,
      startsAt,
      endsAt,
      endsWithOffer,
    },
  };
}

export const parseNewPopup = (body: unknown): Parsed<PopupDraftInput> => parseDraft(body, null);

const storedPicture = ({ phone, linkPath, ...picture }: PopupPicture): Record<string, unknown> => ({
  ...picture,
  ...(phone === null ? {} : { phone }),
  ...(linkPath === null ? {} : { linkPath }),
});

const storedPictures = ({ desktop, phone, description }: SignUpPictures) => ({
  desktop,
  phone,
  description,
});

const storedArt = ({ byLanguage, ...main }: SignUpArt): Record<string, unknown> => ({
  ...storedPictures(main),
  byLanguage: Object.fromEntries(
    Object.entries(byLanguage).map(([language, pictures]) => [language, storedPictures(pictures)]),
  ),
});

const storedImage = ({ phone, ...image }: PopupImage): Record<string, unknown> => ({
  ...image,
  ...(phone === null ? {} : { phone }),
});

/**
 * The stored forms (jsonb): an absent optional field is left out, not stored as null, and so is the
 * default layout and alignment and an absent phone picture (a release from before those fields can then still
 * read the popup).
 */
export const storedContent = ({
  layout,
  alignment,
  image,
  picture,
  look,
  art,
  benefits,
  ...content
}: PopupContent): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries(content).filter(([, value]) => value !== null)),
  ...(layout === 'card' ? {} : { layout }),
  ...(look === null || look === 'text' ? {} : { look }),
  ...(art === null ? {} : { art: storedArt(art) }),
  ...(benefits.length === 0 ? {} : { benefits: [...benefits] }),
  ...(image === null ? {} : { image: storedImage(image) }),
  ...(picture === null ? {} : { picture: storedPicture(picture) }),
  ...(alignment === 'center' ? {} : { alignment }),
});
export const storedTargeting = (targeting: PopupTargeting): Record<string, unknown> => ({
  audience: targeting.audience,
  devices: targeting.devices,
  areas: [...targeting.areas],
  pages: targeting.pages.map((page) => ({
    scope: page.scope,
    ...(page.scopeId === null ? {} : { scopeId: page.scopeId }),
    includeSubcategories: page.includeSubcategories,
  })),
  ...(targeting.holdoutPercent === null ? {} : { holdoutPercent: targeting.holdoutPercent }),
});
export const storedTiming = (timing: PopupTiming): Record<string, unknown> => ({
  trigger: timing.trigger,
  ...(waits(timing.trigger) ? { delaySeconds: timing.delaySeconds } : {}),
  ...(timing.pageNumber === null ? {} : { pageNumber: timing.pageNumber }),
  restDays: timing.restDays,
  maxViews: timing.maxViews,
});

/** Long descriptions in many languages: said here, not by the database. */
export const isTooLarge = (content: PopupContent): boolean =>
  content.art !== null && jsonbBytes(storedContent(content)) > CONTENT_BYTES_MAX;

/** A sign-up form without its discount: the text look, since a picture may have the amount on it. */
export const withoutDiscount = (content: PopupContent): PopupContent => ({
  ...content,
  look: 'text',
  art: null,
  offer: null,
  offerFacts: null,
});

/** Whether a body asks for a sign-up form with an offer, whose facts are read before it is saved. */
export const asksSignUpOffer = (body: unknown): boolean =>
  isRecord(body) &&
  isRecord(body.content) &&
  body.content.layout === 'sign-up' &&
  body.content.offer != null;

/** Reads stored JSON back through the same checks; a row that no longer passes is not served. */
export function readContent(stored: unknown): PopupContent | null {
  const problems: Problems = [];
  const content = parseContent(problems, 'content', stored, true);
  return problems.length === 0 ? content : null;
}
export function readTargeting(stored: unknown): PopupTargeting | null {
  const problems: Problems = [];
  const targeting = parseTargeting(problems, 'targeting', stored);
  if (problems.length > 0 || targeting === null) return null;
  // What a body may leave out for its default is always stored: without it the row is damaged.
  const named =
    targeting.audience !== 'guests' || (isRecord(stored) && stored.holdoutPercent != null);
  return named ? targeting : null;
}
export function readTiming(stored: unknown): PopupTiming | null {
  const problems: Problems = [];
  const timing = parseTiming(problems, 'timing', stored);
  if (problems.length > 0 || timing === null) return null;
  const named =
    timing.trigger !== 'page-number' ||
    (isRecord(stored) && stored.pageNumber != null && stored.delaySeconds != null);
  return named ? timing : null;
}

/** Whether a stored version belongs to a sign-up form, also when the rest of it cannot be read. */
export const isStoredSignUp = (stored: unknown): boolean =>
  isRecord(stored) && stored.layout === 'sign-up';

/**
 * Whether the parts of one version belong together (`signUpProblems`, for stored rows): without it a
 * form for guests could be shown to everyone. Such a row is never served, approved or resumed.
 */
export const partsFit = (
  content: PopupContent,
  targeting: PopupTargeting,
  timing: PopupTiming,
): boolean => {
  const signUp = content.layout === 'sign-up';
  return (
    (targeting.audience === 'guests') === signUp && (timing.trigger === 'page-number') === signUp
  );
};

/** A stored version as the input of a new draft; null when a stored part no longer passes the checks. */
export function draftOfVersion(
  version: Pick<
    PopupDraftInput,
    'internalName' | 'format' | 'priority' | 'startsAt' | 'endsAt' | 'endsWithOffer'
  > & {
    readonly content: unknown;
    readonly targeting: unknown;
    readonly timing: unknown;
  },
): PopupDraftInput | null {
  const content = readContent(version.content);
  const targeting = readTargeting(version.targeting);
  const timing = readTiming(version.timing);
  if (content === null || targeting === null || timing === null) return null;
  if (!partsFit(content, targeting, timing)) return null;
  return {
    internalName: version.internalName,
    format: version.format,
    content,
    targeting,
    timing,
    priority: version.priority,
    startsAt: version.startsAt,
    endsAt: version.endsAt,
    endsWithOffer: version.endsWithOffer,
  };
}

const COPY_SUFFIX = ' (copy)';
/** The name of a copy: the source's, cut when needed, and "(copy)", within {@link NAME_MAX}. */
export function copyName(name: string): string {
  const base = Array.from(name).slice(0, NAME_MAX - COPY_SUFFIX.length);
  return `${base.join('').trimEnd()}${COPY_SUFFIX}`;
}

/** How long a copy runs until an editor chooses its own window. */
export const COPY_WINDOW_DAYS = 7;
/**
 * The window of a copy: seven days from the next midnight on the Market's clock. A copy of a popup
 * without an end has none either.
 */
export function copyWindow(
  now: Temporal.Instant,
  zone: string,
  source: Pick<PopupWindow, 'endsAt'>,
): PopupWindow {
  const start = now.toZonedDateTimeISO(zone).startOfDay().add({ days: 1 });
  return {
    startsAt: start.toInstant(),
    endsAt: hasNoEnd(source.endsAt) ? NO_END : start.add({ days: COPY_WINDOW_DAYS }).toInstant(),
  };
}

/** Whether an area was saved as a UUID, before areas were named by their code: no buyer is in it. */
export const isOldArea = (area: string): boolean => UUID.test(area);

/**
 * The parts of a targeting the buyer site cannot show, each on its own field (code `not-served`): a
 * page row whose scope is in {@link UNSERVED_PAGE_SCOPES}, and a delivery area saved as a UUID, before
 * popup upgrade PR 4.2 named areas by their code: no buyer is ever in it. Empty: every part of the
 * targeting can be shown.
 */
export function unservedTargets(targeting: PopupTargeting): Problems {
  const found: Problems = [];
  for (const [index, area] of targeting.areas.entries()) {
    if (isOldArea(area)) found.push({ path: `targeting.areas[${index}]`, code: 'not-served' });
  }
  for (const [index, page] of targeting.pages.entries()) {
    if (UNSERVED_PAGE_SCOPES.includes(page.scope)) {
      found.push({ path: `targeting.pages[${index}].scope`, code: 'not-served' });
    }
  }
  return found;
}

/** The code of {@link unservedParts} for a sign-up form of a Market where they are turned off. */
export const SIGN_UP_OFF = 'switched-off';

/**
 * All a version has that the buyer site cannot show: its layout, a sign-up form while the Market has
 * them turned off (`signUpForms` false; code {@link SIGN_UP_OFF}), and {@link unservedTargets}.
 */
export const unservedParts = (
  content: PopupContent | null,
  targeting: PopupTargeting | null,
  signUpForms: boolean,
): Problems => [
  ...(content?.layout === 'sign-up' && !signUpForms
    ? [{ path: 'content.layout', code: SIGN_UP_OFF }]
    : []),
  ...(content !== null && UNSERVED_LAYOUTS.includes(content.layout)
    ? [{ path: 'content.layout', code: 'not-served' }]
    : []),
  ...(targeting === null ? [] : unservedTargets(targeting)),
];

// ---- state --------------------------------------------------------------------------------

export type StoredPopupState = 'draft' | 'approved' | 'paused' | 'archived';
export type PopupStatus = SlideStatus;
export type PopupStateFacts = StateFacts;
/** The status the admin sees: the same lifecycle as a slide. */
export const popupStatusOf = statusOf;

// ---- the buyer read -------------------------------------------------------------------------

/** The page kinds the buyer app asks about; there is no kind for a page that never has a popup. */
export const PAGE_KINDS = ['home', 'category', 'product', 'seller', 'landing'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** The page the buyer is on: its kind and, but for the home page, the entity id. */
export interface PopupPageRequest {
  readonly kind: PageKind;
  readonly id: string | null;
}

export interface PopupAsk {
  readonly page: PopupPageRequest;
  readonly device: 'desktop' | 'mobile';
  /** The code of the delivery area of the place the buyer chose; null: none chosen, or none known. */
  readonly area: string | null;
  /** The language the buyer reads the site in; null: the default one. */
  readonly language: string | null;
}

/** The `language` of a request: a code, or null when it names none. */
export function languageOf(problems: Problems, value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value === 'string' && LANGUAGE.test(value)) return value;
  problem(problems, 'language', 'format');
  return null;
}

export function parsePopupAsk(input: unknown): Parsed<PopupAsk> {
  const problems: Problems = [];
  const raw = isRecord(input) ? input : {};
  for (const key of Object.keys(raw)) {
    if (!['page', 'id', 'device', 'area', 'language'].includes(key)) {
      problem(problems, key, 'unknown-field');
    }
  }
  const kind = oneOf(problems, 'page', raw.page, PAGE_KINDS);
  const device = oneOf(problems, 'device', raw.device, ['desktop', 'mobile'] as const);
  let id: string | null = null;
  if (raw.id !== undefined) {
    id = uuid(problems, 'id', raw.id)?.toLowerCase() ?? null;
    if (kind === 'home') problem(problems, 'id', 'not-allowed');
  } else if (kind !== null && kind !== 'home') {
    problem(problems, 'id', 'required');
  }
  const area = raw.area === undefined ? null : areaCode(problems, 'area', raw.area);
  const language = languageOf(problems, raw.language);
  if (problems.length > 0 || kind === null || device === null) return { ok: false, problems };
  return { ok: true, value: { page: { kind, id }, device, area, language } };
}

/** Whether a page entry of a popup covers the page asked for (`categoryChain`: the category and its ancestors). */
export function pageCovers(
  entry: PopupPage,
  page: PopupPageRequest,
  categoryChain: readonly string[],
): boolean {
  switch (entry.scope) {
    case 'all':
      return true;
    case 'home':
      return page.kind === 'home';
    case 'category':
      if (page.kind !== 'category') return false;
      if (entry.scopeId === null) return true;
      return entry.includeSubcategories
        ? categoryChain.includes(entry.scopeId)
        : entry.scopeId === page.id;
    case 'product':
      return page.kind === 'product' && (entry.scopeId === null || entry.scopeId === page.id);
    case 'seller':
      return page.kind === 'seller' && entry.scopeId === page.id;
    case 'landing':
      return page.kind === 'landing' && entry.scopeId === page.id;
  }
}

/** Whether the targeting of a popup meets this buyer's page, device and area. */
export function targetingMatches(
  targeting: PopupTargeting,
  ask: PopupAsk,
  categoryChain: readonly string[],
): boolean {
  if (targeting.devices !== 'all' && targeting.devices !== ask.device) return false;
  if (targeting.areas.length > 0 && (ask.area === null || !targeting.areas.includes(ask.area))) {
    return false;
  }
  return targeting.pages.some((entry) => pageCovers(entry, ask.page, categoryChain));
}

/** Whether only the delivery area, which the request does not name, keeps the popup from this buyer. */
export function waitsForArea(
  targeting: PopupTargeting,
  ask: PopupAsk,
  categoryChain: readonly string[],
): boolean {
  return (
    ask.area === null &&
    targeting.areas.length > 0 &&
    targetingMatches({ ...targeting, areas: [] }, ask, categoryChain)
  );
}

export interface ServedPopup {
  readonly popupId: string;
  readonly priority: number;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
}

const isLive = (p: PopupWindow, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(p.startsAt, now) <= 0 && Temporal.Instant.compare(now, p.endsAt) < 0;

/** The order buyers are offered popups in: the larger priority, then the later start, then the id. */
export const servedOrder = (a: ServedPopup, b: ServedPopup): number =>
  b.priority - a.priority ||
  Temporal.Instant.compare(b.startsAt, a.startsAt) ||
  (a.popupId < b.popupId ? -1 : a.popupId > b.popupId ? 1 : 0);

/** The popups to show now, best first ({@link servedOrder}). */
export function showNow<T extends ServedPopup>(popups: readonly T[], now: Temporal.Instant): T[] {
  return popups.filter((p) => isLive(p, now)).sort(servedOrder);
}

/**
 * The priority `popup` needs to be offered just before `other`, and just after it: always the
 * nearest one that does, so nothing about `other` changes. Null: it would leave the range, as
 * `other` already stands at that end.
 */
export function prioritiesBeside(
  popup: ServedPopup,
  other: ServedPopup,
): { readonly before: number | null; readonly after: number | null } {
  const winsTie = servedOrder({ ...popup, priority: other.priority }, other) < 0;
  const before = winsTie ? other.priority : other.priority + 1;
  const after = winsTie ? other.priority - 1 : other.priority;
  return {
    before: before > PRIORITY_MAX ? null : before,
    after: after < PRIORITY_MIN ? null : after,
  };
}

/** The nearest start or end after `now` among the candidates ("no end" is none); null: none ahead. */
export function nextChange(
  candidates: readonly PopupWindow[],
  now: Temporal.Instant,
): Temporal.Instant | null {
  let next: Temporal.Instant | null = null;
  for (const c of candidates) {
    for (const t of [c.startsAt, c.endsAt]) {
      if (
        Temporal.Instant.compare(t, now) > 0 &&
        !hasNoEnd(t) &&
        (next === null || Temporal.Instant.compare(t, next) < 0)
      ) {
        next = t;
      }
    }
  }
  return next;
}
