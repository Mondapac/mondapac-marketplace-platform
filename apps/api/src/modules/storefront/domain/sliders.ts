import { parseId, Temporal } from '@mondapac/shared-kernel';
import {
  at,
  closedObject,
  image,
  isRecord,
  list,
  oneOf,
  problem,
  uuid,
  wholeNumber,
  type Problems,
} from './fields';
import { flag } from './link-fields';
import {
  parseRecurrence,
  recurrenceSlotAt,
  type ShowcaseRecurrence,
  type Weekday,
} from './showcase-recurrence';
import { parseSliderTarget, type SliderLinkStatus, type SliderTarget } from './slider-targets';
import { instant, plain } from './slides';

// The slider document (slider design v5, phase 1, PR 1.1): the slides of one slider, in order, and
// how it is shown. Content is data: plain texts, a picture of the library and a typed target
// inside the site. What depends on others (is the target live) or acts at once (a slide's switch)
// is never in the document. Pure.
//
// Later PRs add keys (offer 1.5, more views 2.1, crop 2.2, weekly times and targeting 3.1). A new
// key is required in what the editor sends and takes its default in `readStoredSlider`, so versions
// stored before it are still served. 2.2 added `picture.focus` and `picture.phone`; 3.1 the weekly
// `when` and a slide's `show` (device, categories, stores).

export const SLIDER_LIMITS = {
  /** Sliders of one Market that are not archived (the table's `slot` CHECK says the same). */
  sliders: 100,
  name: 80,
  /** Saves, publishes and restores of one slider; copy the slider to go on after that. */
  versions: 500,
  slides: 30,
  /** Full-width (and Peek) slides on the site at one moment. */
  live: 8,
  /** Cards on the site at one moment, and the fewest a Cards slider is published with. */
  liveCards: 12,
  minCards: 3,
  /** Cards a wide screen shows side by side. */
  minCardsPerView: 2,
  maxCardsPerView: 6,
  /** The section title above a Peek or Cards row. */
  title: 60,
  label: 40,
  headline: 60,
  text: 160,
  buttonLabel: 24,
  alt: 160,
  /** The pictures of one slide for other languages: room for every one of the registry (ADR-0068). */
  languages: 20,
  /** Categories, and stores, one slide may be limited to (PR 3.1). */
  showTargets: 20,
  minSeconds: 5,
  maxSeconds: 10,
  /** The document as JSON; the table's CHECK is twice that (JSONB prints with spaces). */
  bytes: 64 * 1024,
} as const;

/** Full width, one large card with the edge of the next (PR 2.1), a row of cards (PR 2.1). */
export const SLIDER_VIEWS = ['hero', 'peek', 'cards'] as const;
export type SliderView = (typeof SLIDER_VIEWS)[number];
export const SLIDER_HEIGHTS = ['low', 'medium', 'high'] as const;
/** The heights a Peek slider may have (design section 3). */
export const PEEK_HEIGHTS = ['low', 'medium'] as const;
/** The shape of a card's picture in the Cards view. */
export const CARD_SHAPES = ['portrait', 'square', 'landscape', 'round'] as const;
export const SLIDER_INDICATORS = ['dots', 'titles', 'counter'] as const;
export const SLIDER_AUTOPLAY = ['off', 'desktop', 'everywhere'] as const;
export const SLIDE_STYLES = ['beside', 'over', 'picture-only'] as const;
export const SLIDE_TEXT_SIDES = ['start', 'center', 'end'] as const;
/** Roles of the Appearance colours, never a colour value. */
export const SLIDE_BACKGROUNDS = ['plain', 'soft', 'brand', 'dark'] as const;
export const SLIDE_WHEN_KINDS = ['always', 'dates', 'weekly', 'offer'] as const;
/** Where a slide is drawn (PR 3.1): by the site's own stylesheet, so one page answer serves every screen. */
export const SLIDE_DEVICES = ['all', 'phone', 'desktop'] as const;
export type SlideDevice = (typeof SLIDE_DEVICES)[number];
/** What an offer slide may follow (PR 1.5): a product on special, a platform promotion, the first-order discount. */
export const SLIDE_OFFER_KINDS = ['product-special', 'promotion', 'first-order'] as const;

export interface SliderDisplay {
  readonly height: (typeof SLIDER_HEIGHTS)[number];
  readonly indicator: (typeof SLIDER_INDICATORS)[number];
  readonly autoplay: (typeof SLIDER_AUTOPLAY)[number];
  /** Seconds between two slides when it moves by itself. */
  readonly seconds: number;
  /** Cards: how many cards a wide screen shows side by side. */
  readonly cardsPerView: number;
  /** Cards: the shape of every card's picture. */
  readonly cardShape: (typeof CARD_SHAPES)[number];
  /** Peek and Cards: the section's title above the row; null: none. */
  readonly title: string | null;
  /** Peek and Cards: where "See all" beside the title leads; null: no such link. */
  readonly seeAll: SliderTarget | null;
}

/**
 * The point of a picture that must stay in view when a frame of another shape cuts it, in whole
 * percent of its width and height from the top left (50, 50: the centre). PR 2.2.
 */
export interface PictureFocus {
  readonly x: number;
  readonly y: number;
}

export const CENTRE: PictureFocus = { x: 50, y: 50 };

/**
 * A separate picture for phones (PR 2.2): a library picture (its id) uploaded in its tall 4:5 shape,
 * drawn on a phone instead of the main one. Its description is the main picture's.
 */
export interface SlidePhonePicture {
  readonly ref: string;
  readonly focus: PictureFocus;
}

export interface SlidePicture {
  /** A picture of the slide image library (its id) or one of the ready-made pictures (its key). */
  readonly ref: string;
  /** What the picture shows; null when it is decoration beside a text. */
  readonly alt: string | null;
  /** What stays in view of the main picture (and of the language ones, whose layout it shares). */
  readonly focus: PictureFocus;
  /** Null: a phone shows the main picture, cut around its focus. */
  readonly phone: SlidePhonePicture | null;
  /** `picture-only`: the picture for a language of the site, its words being in the picture. */
  readonly languages: readonly {
    readonly language: string;
    readonly ref: string;
    readonly alt: string | null;
  }[];
}

/** The offer an offer slide follows; the slide starts and ends with it (design v5, section 8). */
export type SlideOfferRef =
  | { readonly kind: 'product-special'; readonly productId: string }
  | { readonly kind: 'promotion'; readonly id: string }
  | { readonly kind: 'first-order' };

export type SlideWhen =
  | { readonly kind: 'always' }
  /** ISO instants; either end may be open, not both. */
  | { readonly kind: 'dates'; readonly startsAt: string | null; readonly endsAt: string | null }
  /**
   * Every week on `days` (ISO, 1 Monday to 7 Sunday) from `from` to `to`, Market time (PR 3.1, the
   * showcases' weekly rule: `to` before `from` runs past midnight), inside an optional window: both
   * ends may be open (design section 8: no end date is needed).
   */
  | {
      readonly kind: 'weekly';
      readonly days: readonly Weekday[];
      readonly from: string;
      readonly to: string;
      readonly startsAt: string | null;
      readonly endsAt: string | null;
    }
  /**
   * Shown only while the offer is: its start and end are the offer's, never typed. `showLine`: the
   * server's offer line (price or reward, end, condition) is drawn on the slide.
   */
  | { readonly kind: 'offer'; readonly offer: SlideOfferRef; readonly showLine: boolean };

/**
 * Who sees a slide (PR 3.1). `device`: drawn on every screen, only below the phone width or only
 * from it on; the site's stylesheet decides, so the page answer is the same for all. `categories`
 * and `sellers`: when either names one, the slide is shown only on the page of such a category (or
 * one below it) or of such a store; on every other page it is left out by the server.
 */
export interface SlideShow {
  readonly device: SlideDevice;
  readonly categories: readonly string[];
  readonly sellers: readonly string[];
}

export const SHOW_EVERYWHERE: SlideShow = { device: 'all', categories: [], sellers: [] };

export interface SliderSlide {
  /** Stable in every version and restore; the switch and the statistics are kept by it. */
  readonly id: string;
  readonly style: (typeof SLIDE_STYLES)[number];
  readonly textSide: (typeof SLIDE_TEXT_SIDES)[number];
  readonly background: (typeof SLIDE_BACKGROUNDS)[number];
  readonly picture: SlidePicture | null;
  readonly label: string | null;
  readonly headline: string | null;
  readonly text: string | null;
  readonly buttonLabel: string | null;
  /** Null: the slide opens nothing. */
  readonly target: SliderTarget | null;
  readonly when: SlideWhen;
  /** Where and to whom it is shown (PR 3.1). */
  readonly show: SlideShow;
  /** A paid place: buyers see "Sponsored". */
  readonly sponsored: boolean;
}

export interface SliderDocument {
  readonly view: SliderView;
  readonly display: SliderDisplay;
  /** Shown only while no other slide is; null: the slider is then not shown at all. */
  readonly fallbackSlideId: string | null;
  readonly slides: readonly SliderSlide[];
}

export const EMPTY_SLIDER: SliderDocument = {
  view: 'hero',
  display: {
    height: 'medium',
    indicator: 'dots',
    autoplay: 'desktop',
    seconds: 7,
    cardsPerView: 4,
    cardShape: 'square',
    title: null,
    seeAll: null,
  },
  fallbackSlideId: null,
  slides: [],
};

/**
 * What a view does not offer (design section 3): Peek and Cards never move by themselves (the edge
 * of the next card is their indicator) and a Peek slider is not high. The editor sets these when
 * the view changes; a document that breaks them is refused.
 */
export const DISPLAY_FOR_VIEW: Readonly<
  Record<
    SliderView,
    { readonly autoplay?: SliderDisplay['autoplay']; readonly heights: readonly string[] }
  >
> = {
  hero: { heights: SLIDER_HEIGHTS },
  peek: { autoplay: 'off', heights: PEEK_HEIGHTS },
  cards: { autoplay: 'off', heights: SLIDER_HEIGHTS },
};

/** Slides of this view on the site at one moment (without the fallback). */
export const liveLimitOf = (view: SliderView): number =>
  view === 'cards' ? SLIDER_LIMITS.liveCards : SLIDER_LIMITS.live;

// ---- checking -------------------------------------------------------------------------------

const LANGUAGE = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/u;

const textOf = (problems: Problems, path: string, value: unknown, max: number): string | null => {
  if (value === undefined) problem(problems, path, 'required');
  return plain(problems, path, value, max, true);
};

const nullable = <T>(
  problems: Problems,
  path: string,
  value: unknown,
  parse: (problems: Problems, path: string, value: unknown) => T | null,
): T | null => {
  if (value === null) return null;
  if (value === undefined) {
    problem(problems, path, 'required');
    return null;
  }
  return parse(problems, path, value);
};

/** A picture's `ref` and `alt`; the alt text may be missing (a publish asks for it when needed). */
function pictureFile(
  problems: Problems,
  path: string,
  value: Record<string, unknown>,
): { readonly ref: string; readonly alt: string | null } | null {
  const checked = image(problems, path, { ref: value.ref, alt: 'x' });
  const alt = textOf(problems, at(path, 'alt'), value.alt, SLIDER_LIMITS.alt);
  return checked === null ? null : { ref: checked.ref, alt };
}

function parseFocus(problems: Problems, path: string, value: unknown): PictureFocus | null {
  if (value === undefined) {
    problem(problems, path, 'required');
    return null;
  }
  if (!closedObject(problems, path, value, ['x', 'y'])) return null;
  const x = wholeNumber(problems, at(path, 'x'), value.x, 0, 100);
  const y = wholeNumber(problems, at(path, 'y'), value.y, 0, 100);
  return x === null || y === null ? null : { x, y };
}

function parsePhone(problems: Problems, path: string, value: unknown): SlidePhonePicture | null {
  if (!closedObject(problems, path, value, ['ref', 'focus'])) return null;
  // Only an upload has the tall size a phone is given: never a ready-made picture.
  const ref = uuid(problems, at(path, 'ref'), value.ref);
  const focus = parseFocus(problems, at(path, 'focus'), value.focus);
  return ref === null || focus === null ? null : { ref, focus };
}

function parsePicture(problems: Problems, path: string, value: unknown): SlidePicture | null {
  if (!closedObject(problems, path, value, ['ref', 'alt', 'focus', 'phone', 'languages'])) {
    return null;
  }
  const file = pictureFile(problems, path, value);
  const before = problems.length;
  const focus = parseFocus(problems, at(path, 'focus'), value.focus);
  const phone = nullable(problems, at(path, 'phone'), value.phone, parsePhone);
  const partsFailed = problems.length > before;
  const seen = new Set<string>();
  const languages = list(
    problems,
    at(path, 'languages'),
    value.languages,
    0,
    SLIDER_LIMITS.languages,
    (entryPath, entry) => {
      if (!closedObject(problems, entryPath, entry, ['language', 'ref', 'alt'])) return null;
      const language = entry.language;
      if (typeof language !== 'string' || !LANGUAGE.test(language)) {
        problem(
          problems,
          at(entryPath, 'language'),
          language === undefined ? 'required' : 'format',
        );
        return null;
      }
      if (seen.has(language)) problem(problems, at(entryPath, 'language'), 'duplicate');
      seen.add(language);
      const own = pictureFile(problems, entryPath, entry);
      return own === null ? null : { language, ...own };
    },
  );
  return file === null || languages === null || focus === null || partsFailed
    ? null
    : { ...file, focus, phone, languages };
}

function parseWhen(problems: Problems, path: string, value: unknown): SlideWhen | null {
  if (!isRecord(value)) {
    problem(problems, path, value === undefined ? 'required' : 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, SLIDE_WHEN_KINDS);
  if (kind === null) return null;
  if (kind === 'always') return closedObject(problems, path, value, ['kind']) ? { kind } : null;
  if (kind === 'offer') return parseOfferWhen(problems, path, value);
  if (kind === 'weekly') return parseWeeklyWhen(problems, path, value);
  if (!closedObject(problems, path, value, ['kind', 'startsAt', 'endsAt'])) return null;
  const window = parseWindow(problems, path, value);
  if (window === null) return null;
  if (window.startsAt === null && window.endsAt === null) {
    problem(problems, path, 'required');
    return null;
  }
  return { kind, ...window };
}

/** The `startsAt` and `endsAt` of a `when`, each an instant or null, the end after the start. */
function parseWindow(
  problems: Problems,
  path: string,
  value: Record<string, unknown>,
): { readonly startsAt: string | null; readonly endsAt: string | null } | null {
  const before = problems.length;
  const end = (key: 'startsAt' | 'endsAt') => {
    if (value[key] === undefined) {
      problem(problems, at(path, key), 'required');
      return null;
    }
    return value[key] === null ? null : instant(problems, at(path, key), value[key]);
  };
  const startsAt = end('startsAt');
  const endsAt = end('endsAt');
  if (problems.length > before) return null;
  if (startsAt !== null && endsAt !== null && Temporal.Instant.compare(endsAt, startsAt) <= 0) {
    problem(problems, at(path, 'endsAt'), 'before-start');
    return null;
  }
  // One written form of an instant, so the same time is never a change.
  return { startsAt: startsAt?.toString() ?? null, endsAt: endsAt?.toString() ?? null };
}

function parseWeeklyWhen(
  problems: Problems,
  path: string,
  value: Record<string, unknown>,
): SlideWhen | null {
  if (!closedObject(problems, path, value, ['kind', 'days', 'from', 'to', 'startsAt', 'endsAt'])) {
    return null;
  }
  const before = problems.length;
  const rule = parseRecurrence(problems, path, {
    days: value.days,
    from: value.from,
    to: value.to,
  });
  const window = parseWindow(problems, path, value);
  if (problems.length > before || rule === null || window === null) return null;
  return { kind: 'weekly', days: rule.days, from: rule.from, to: rule.to, ...window };
}

const ids = (problems: Problems, path: string, value: unknown): string[] | null => {
  const seen = new Set<string>();
  return list(problems, path, value, 0, SLIDER_LIMITS.showTargets, (itemPath, entry) => {
    const id = uuid(problems, itemPath, entry);
    if (id !== null && seen.has(id)) problem(problems, itemPath, 'duplicate');
    if (id !== null) seen.add(id);
    return id;
  });
};

function parseShow(problems: Problems, path: string, value: unknown): SlideShow | null {
  if (!closedObject(problems, path, value, ['device', 'categories', 'sellers'])) return null;
  const before = problems.length;
  const device = oneOf(problems, at(path, 'device'), value.device, SLIDE_DEVICES);
  const categories = ids(problems, at(path, 'categories'), value.categories);
  const sellers = ids(problems, at(path, 'sellers'), value.sellers);
  if (problems.length > before || device === null || categories === null || sellers === null) {
    return null;
  }
  return { device, categories, sellers };
}

function parseOfferWhen(
  problems: Problems,
  path: string,
  value: Record<string, unknown>,
): SlideWhen | null {
  if (!closedObject(problems, path, value, ['kind', 'offer', 'showLine'])) return null;
  const before = problems.length;
  const showLine = flag(problems, at(path, 'showLine'), value.showLine);
  const offer = parseOfferRef(problems, at(path, 'offer'), value.offer);
  if (problems.length > before || showLine === null || offer === null) return null;
  return { kind: 'offer', offer, showLine };
}

function parseOfferRef(problems: Problems, path: string, value: unknown): SlideOfferRef | null {
  if (!isRecord(value)) {
    problem(problems, path, value === undefined ? 'required' : 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, SLIDE_OFFER_KINDS);
  if (kind === null) return null;
  if (kind === 'first-order') {
    return closedObject(problems, path, value, ['kind']) ? { kind } : null;
  }
  const key = kind === 'product-special' ? 'productId' : 'id';
  if (!closedObject(problems, path, value, ['kind', key])) return null;
  const id = uuid(problems, at(path, key), value[key]);
  if (id === null) return null;
  return kind === 'product-special' ? { kind, productId: id } : { kind, id };
}

/** The offer a slide follows, or null for a slide with its own dates. */
export const slideOfferOf = (slide: SliderSlide): SlideOfferRef | null =>
  slide.when.kind === 'offer' ? slide.when.offer : null;

/** One key per offer, for asking and keeping the offers' answers. */
export const slideOfferKey = (ref: SlideOfferRef): string =>
  ref.kind === 'first-order'
    ? 'first-order'
    : `${ref.kind}:${ref.kind === 'product-special' ? ref.productId : ref.id}`;

/** The distinct offers the slides of a document follow. */
export function sliderOffers(document: SliderDocument): SlideOfferRef[] {
  const found = new Map<string, SlideOfferRef>();
  for (const slide of document.slides) {
    const ref = slideOfferOf(slide);
    if (ref !== null) found.set(slideOfferKey(ref), ref);
  }
  return [...found.values()];
}

/** A version 7 UUID, as every id the audit names: the switch of the slide records it there. */
const slideId = (problems: Problems, path: string, value: unknown): string | null => {
  if (typeof value === 'string' && parseId(value).ok) return value;
  problem(problems, path, value === undefined ? 'required' : 'format');
  return null;
};

function parseSlide(problems: Problems, path: string, value: unknown): SliderSlide | null {
  const before = problems.length;
  if (
    !closedObject(problems, path, value, [
      'id',
      'style',
      'textSide',
      'background',
      'picture',
      'label',
      'headline',
      'text',
      'buttonLabel',
      'target',
      'when',
      'show',
      'sponsored',
    ])
  ) {
    return null;
  }
  const id = slideId(problems, at(path, 'id'), value.id);
  const style = oneOf(problems, at(path, 'style'), value.style, SLIDE_STYLES);
  const textSide = oneOf(problems, at(path, 'textSide'), value.textSide, SLIDE_TEXT_SIDES);
  const background = oneOf(problems, at(path, 'background'), value.background, SLIDE_BACKGROUNDS);
  const picture = nullable(problems, at(path, 'picture'), value.picture, parsePicture);
  const label = textOf(problems, at(path, 'label'), value.label, SLIDER_LIMITS.label);
  const headline = textOf(problems, at(path, 'headline'), value.headline, SLIDER_LIMITS.headline);
  const text = textOf(problems, at(path, 'text'), value.text, SLIDER_LIMITS.text);
  const buttonLabel = textOf(
    problems,
    at(path, 'buttonLabel'),
    value.buttonLabel,
    SLIDER_LIMITS.buttonLabel,
  );
  const target = nullable(problems, at(path, 'target'), value.target, parseSliderTarget);
  const when = parseWhen(problems, at(path, 'when'), value.when);
  const show = parseShow(problems, at(path, 'show'), value.show);
  const sponsored = flag(problems, at(path, 'sponsored'), value.sponsored);
  if (
    problems.length > before ||
    id === null ||
    style === null ||
    textSide === null ||
    background === null ||
    when === null ||
    show === null ||
    sponsored === null
  ) {
    return null;
  }
  return {
    id,
    style,
    textSide,
    background,
    picture,
    label,
    headline,
    text,
    buttonLabel,
    target,
    when,
    show,
    sponsored,
  };
}

const DISPLAY_KEYS = [
  'height',
  'indicator',
  'autoplay',
  'seconds',
  'cardsPerView',
  'cardShape',
  'title',
  'seeAll',
] as const;

function parseDisplay(problems: Problems, path: string, value: unknown): SliderDisplay | null {
  if (!closedObject(problems, path, value, DISPLAY_KEYS)) return null;
  const height = oneOf(problems, at(path, 'height'), value.height, SLIDER_HEIGHTS);
  const indicator = oneOf(problems, at(path, 'indicator'), value.indicator, SLIDER_INDICATORS);
  const autoplay = oneOf(problems, at(path, 'autoplay'), value.autoplay, SLIDER_AUTOPLAY);
  const seconds = wholeNumber(
    problems,
    at(path, 'seconds'),
    value.seconds,
    SLIDER_LIMITS.minSeconds,
    SLIDER_LIMITS.maxSeconds,
  );
  const cardsPerView = wholeNumber(
    problems,
    at(path, 'cardsPerView'),
    value.cardsPerView,
    SLIDER_LIMITS.minCardsPerView,
    SLIDER_LIMITS.maxCardsPerView,
  );
  const cardShape = oneOf(problems, at(path, 'cardShape'), value.cardShape, CARD_SHAPES);
  const title = textOf(problems, at(path, 'title'), value.title, SLIDER_LIMITS.title);
  const seeAll = nullable(problems, at(path, 'seeAll'), value.seeAll, parseSliderTarget);
  return height === null ||
    indicator === null ||
    autoplay === null ||
    seconds === null ||
    cardsPerView === null ||
    cardShape === null ||
    (value.seeAll !== null && seeAll === null)
    ? null
    : { height, indicator, autoplay, seconds, cardsPerView, cardShape, title, seeAll };
}

/** The display settings the view does not offer, as problems at their paths. */
function checkDisplayForView(
  problems: Problems,
  path: string,
  view: SliderView,
  display: SliderDisplay,
): void {
  const rule = DISPLAY_FOR_VIEW[view];
  if (!rule.heights.includes(display.height)) {
    problem(problems, at(path, 'height'), 'not-for-view');
  }
  if (rule.autoplay !== undefined && display.autoplay !== rule.autoplay) {
    problem(problems, at(path, 'autoplay'), 'not-for-view');
  }
}

/**
 * Checks a whole slider document. Every problem is pushed with its path
 * (`slides[1].picture.ref`); null when there is any. Every upper limit holds here, for a draft
 * too; what a slider still lacks is {@link missingForSliderPublish}.
 */
export function parseSlider(problems: Problems, path: string, raw: unknown): SliderDocument | null {
  const before = problems.length;
  if (!closedObject(problems, path, raw, ['view', 'display', 'fallbackSlideId', 'slides'])) {
    return null;
  }
  const view = oneOf(problems, at(path, 'view'), raw.view, SLIDER_VIEWS);
  const display = parseDisplay(problems, at(path, 'display'), raw.display);
  const fallbackSlideId = nullable(
    problems,
    at(path, 'fallbackSlideId'),
    raw.fallbackSlideId,
    uuid,
  );
  const seen = new Set<string>();
  const slides = list(
    problems,
    at(path, 'slides'),
    raw.slides,
    0,
    SLIDER_LIMITS.slides,
    (slidePath, entry) => {
      const slide = parseSlide(problems, slidePath, entry);
      if (slide !== null && seen.has(slide.id)) {
        problem(problems, at(slidePath, 'id'), 'duplicate');
      }
      if (slide !== null) seen.add(slide.id);
      return slide;
    },
  );
  if (view !== null && display !== null) {
    checkDisplayForView(problems, at(path, 'display'), view, display);
  }
  if (problems.length > before || view === null || display === null || slides === null) return null;
  if (fallbackSlideId !== null && !seen.has(fallbackSlideId)) {
    problem(problems, at(path, 'fallbackSlideId'), 'not-found');
    return null;
  }
  // The fallback is what is left when nothing else is live: never a slide that ends with an offer.
  if (slides.some((slide) => slide.id === fallbackSlideId && slide.when.kind === 'offer')) {
    problem(problems, at(path, 'fallbackSlideId'), 'offer');
    return null;
  }
  const document = { view, display, fallbackSlideId, slides };
  if (new TextEncoder().encode(JSON.stringify(document)).length > SLIDER_LIMITS.bytes) {
    problem(problems, path, 'size');
    return null;
  }
  return document;
}

/**
 * A stored document with the defaults of the keys added after it was written: a version stored
 * before PR 2.1 has no Cards settings, title or See all link, a picture stored before 2.2 has
 * its focus in the centre and no phone picture, and a slide stored before 3.1 is shown everywhere. Unknown keys are kept, so the checks still refuse
 * them; anything else is left as it is, for the checks to judge.
 */
function withLaterDefaults(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  let read: Record<string, unknown> = raw;
  if (isRecord(raw.display)) {
    const stored = raw.display;
    const defaults = Object.fromEntries(
      DISPLAY_KEYS.flatMap((key) => (key in stored ? [] : [[key, EMPTY_SLIDER.display[key]]])),
    );
    read = { ...read, display: { ...defaults, ...stored } };
  }
  if (Array.isArray(raw.slides)) {
    read = {
      ...read,
      slides: raw.slides.map((slide: unknown) => {
        if (!isRecord(slide)) return slide;
        const shown = 'show' in slide ? slide : { ...slide, show: SHOW_EVERYWHERE };
        if (!isRecord(slide.picture)) return shown;
        return { ...shown, picture: { focus: CENTRE, phone: null, ...slide.picture } };
      }),
    };
  }
  return read;
}

/** Reads a stored document back through the same checks; one that fails is never served. */
export function readStoredSlider(raw: unknown): SliderDocument | null {
  return parseSlider([], '', withLaterDefaults(raw));
}

/** The name an admin gives a slider; buyers never see it. */
export function parseSliderName(problems: Problems, path: string, raw: unknown): string | null {
  return plain(problems, path, raw, SLIDER_LIMITS.name, false);
}

// ---- walking --------------------------------------------------------------------------------

/** Every link of a slider: its slides' targets and the See all link of its title. */
export const sliderTargets = (document: SliderDocument): SliderTarget[] => [
  ...document.slides.flatMap((slide) => (slide.target === null ? [] : [slide.target])),
  ...(document.display.seeAll === null ? [] : [document.display.seeAll]),
];

/** Every picture of a slider, each with its path from the document. */
export function sliderPictures(
  document: SliderDocument,
): { readonly path: string; readonly ref: string }[] {
  return document.slides.flatMap((slide, index) => {
    if (slide.picture === null) return [];
    const path = `slides[${index}].picture`;
    return [
      { path: `${path}.ref`, ref: slide.picture.ref },
      ...(slide.picture.phone === null
        ? []
        : [{ path: `${path}.phone.ref`, ref: slide.picture.phone.ref }]),
      ...slide.picture.languages.map((entry, n) => ({
        path: `${path}.languages[${n}].ref`,
        ref: entry.ref,
      })),
    ];
  });
}

/** Every text the admin wrote, by path, for the blocked words warning (paths only leave). */
export function sliderTextsByPath(document: SliderDocument): Record<string, string | null> {
  return Object.fromEntries([
    ['display.title', document.display.title] as [string, string | null],
    ...document.slides.flatMap((slide, index): [string, string | null][] => {
      const path = `slides[${index}]`;
      return [
        [`${path}.label`, slide.label],
        [`${path}.headline`, slide.headline],
        [`${path}.text`, slide.text],
        [`${path}.buttonLabel`, slide.buttonLabel],
        [`${path}.picture.alt`, slide.picture?.alt ?? null],
        ...(slide.picture?.languages ?? []).map((entry, n): [string, string | null] => [
          `${path}.picture.languages[${n}].alt`,
          entry.alt,
        ]),
      ];
    }),
  ]);
}

// ---- publishing -----------------------------------------------------------------------------

/**
 * What a draft still lacks before buyers may see it, by path: no slide, a text slide without a
 * headline, a slide whose words are on or in a picture without one, a picture that is the whole
 * slide without its description (in every language it has), a button that opens nothing, an
 * offer slide that shows a product's price but opens something else (`offer-product`), and a
 * Cards slider with fewer than three cards besides the fallback (`slides`, `too-few`).
 */
export function missingForSliderPublish(document: SliderDocument): Problems {
  const problems: Problems = [];
  const lacks = (path: string) => problem(problems, path, 'incomplete');
  if (document.slides.length === 0) lacks('slides');
  else if (
    document.view === 'cards' &&
    document.slides.filter((slide) => slide.id !== document.fallbackSlideId).length <
      SLIDER_LIMITS.minCards
  ) {
    problem(problems, 'slides', 'too-few');
  }
  document.slides.forEach((slide, index) => {
    const path = `slides[${index}]`;
    if (slide.style !== 'beside' && slide.picture === null) lacks(`${path}.picture`);
    if (slide.style === 'picture-only') {
      if (slide.picture !== null && slide.picture.alt === null) lacks(`${path}.picture.alt`);
      slide.picture?.languages.forEach((entry, n) => {
        if (entry.alt === null) lacks(`${path}.picture.languages[${n}].alt`);
      });
      return;
    }
    if (slide.headline === null) lacks(`${path}.headline`);
    if (slide.buttonLabel !== null && slide.target === null) lacks(`${path}.target`);
  });
  // A slide that shows a product's special price opens that product (Mohammad, PR 1.5 must 7).
  document.slides.forEach((slide, index) => {
    const { when, target } = slide;
    if (when.kind !== 'offer' || !when.showLine || when.offer.kind !== 'product-special') return;
    if (target?.kind !== 'product' || target.id !== when.offer.productId) {
      problem(problems, `slides[${index}].target`, 'offer-product');
    }
  });
  return problems;
}

/** What differs between two versions, counted by slide. */
export interface SliderChanges {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** The slides both hold are in another order. */
  readonly reordered: boolean;
  /** The display settings or the fallback slide differ. */
  readonly display: boolean;
}

export function sliderChanges(before: SliderDocument, after: SliderDocument): SliderChanges {
  const old = new Map(before.slides.map((slide) => [slide.id, JSON.stringify(slide)]));
  const now = new Set(after.slides.map((slide) => slide.id));
  const kept = after.slides.filter((slide) => old.has(slide.id));
  const keptBefore = before.slides.filter((slide) => now.has(slide.id));
  const shownAs = ({ view, display, fallbackSlideId }: SliderDocument) =>
    JSON.stringify([view, display, fallbackSlideId]);
  return {
    added: after.slides.length - kept.length,
    removed: before.slides.length - kept.length,
    changed: kept.filter((slide) => old.get(slide.id) !== JSON.stringify(slide)).length,
    reordered: kept.some((slide, index) => slide.id !== keptBefore[index]!.id),
    display: shownAs(before) !== shownAs(after),
  };
}

export const sameSlider = (a: SliderDocument, b: SliderDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** A copy for another slider: every slide gets a new id, the fallback follows. */
export function copyOfSlider(document: SliderDocument, nextId: () => string): SliderDocument {
  const ids = new Map(document.slides.map((slide) => [slide.id, nextId()]));
  return {
    ...document,
    fallbackSlideId: document.fallbackSlideId === null ? null : ids.get(document.fallbackSlideId)!,
    slides: document.slides.map((slide) => ({ ...slide, id: ids.get(slide.id)! })),
  };
}

// ---- what is on the site --------------------------------------------------------------------

/** Where a slide's own window starts: a dated or weekly slide's `startsAt`; null: open or none. */
export const slideStartOf = ({ when }: SliderSlide): Temporal.Instant | null =>
  (when.kind === 'dates' || when.kind === 'weekly') && when.startsAt !== null
    ? Temporal.Instant.from(when.startsAt)
    : null;
/** Where a slide's own window ends; null: open, or the slide has no dates. */
export const slideEndOf = ({ when }: SliderSlide): Temporal.Instant | null =>
  (when.kind === 'dates' || when.kind === 'weekly') && when.endsAt !== null
    ? Temporal.Instant.from(when.endsAt)
    : null;

const hasStarted = (slide: SliderSlide, now: Temporal.Instant): boolean => {
  const start = slideStartOf(slide);
  return start === null || Temporal.Instant.compare(start, now) <= 0;
};
export const slideHasEnded = (slide: SliderSlide, now: Temporal.Instant): boolean => {
  const end = slideEndOf(slide);
  return end !== null && Temporal.Instant.compare(end, now) <= 0;
};

/** The weekly rule of a weekly slide, in the showcases' shape. */
export const weeklyRuleOf = (slide: SliderSlide): ShowcaseRecurrence | null =>
  slide.when.kind === 'weekly'
    ? { preset: 'custom', days: slide.when.days, from: slide.when.from, to: slide.when.to }
    : null;

/**
 * Whether a weekly slide is inside one of its hours at `now` in the Market's `zone` (its window is
 * asked apart); null for no zone: the hours cannot be told, so the slide is never guessed live.
 */
export function inWeeklyHours(
  slide: SliderSlide,
  now: Temporal.Instant,
  zone: string | null,
): boolean | null {
  const rule = weeklyRuleOf(slide);
  if (rule === null) return true;
  if (zone === null) return null;
  return recurrenceSlotAt(rule, now, zone).active;
}

/** Every start of a weekly slide's hours in `[from, to)`, Market time (wall clock, as showcases). */
export function weeklyStarts(
  slide: SliderSlide,
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string,
): Temporal.Instant[] {
  const rule = weeklyRuleOf(slide);
  if (rule === null) return [];
  const starts: Temporal.Instant[] = [];
  // From the day before (a slot past midnight) to the day after the last.
  let day = from.toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 1 });
  const last = to.toZonedDateTimeISO(zone).toPlainDate().add({ days: 1 });
  while (Temporal.PlainDate.compare(day, last) <= 0) {
    if ((rule.days as readonly number[]).includes(day.dayOfWeek)) {
      const at = day
        .toZonedDateTime({ timeZone: zone, plainTime: Temporal.PlainTime.from(rule.from) })
        .toInstant();
      if (Temporal.Instant.compare(at, from) >= 0 && Temporal.Instant.compare(at, to) < 0) {
        starts.push(at);
      }
    }
    day = day.add({ days: 1 });
  }
  return starts;
}

// --- when a slide is on by its times (PR 3.1) --------------------------------------------------

/** A stretch of time, `start` up to `end` (not included). */
export interface TimeSpan {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

const max = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) >= 0 ? a : b;
const min = (a: Temporal.Instant, b: Temporal.Instant) =>
  Temporal.Instant.compare(a, b) <= 0 ? a : b;
const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

/** Sorted, touching or overlapping spans joined into one. */
export function joinedSpans(spans: readonly TimeSpan[]): TimeSpan[] {
  const sorted = [...spans].sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  const out: TimeSpan[] = [];
  for (const span of sorted) {
    const last = out.at(-1);
    if (last !== undefined && !before(last.end, span.start)) {
      out[out.length - 1] = { start: last.start, end: max(last.end, span.end) };
    } else out.push(span);
  }
  return out;
}

/**
 * Where the slide's hours end when they start at `start`: its `to` on the same day of the Market's
 * clock, or the next day when `to` is not after `from` (the showcase rule). Read from the wall clock
 * directly: the shared rule's lookup is far too slow to run per slot (Mohammad, PR 3.1 review).
 */
function slotEnd(slide: SliderSlide, start: Temporal.Instant, zone: string): Temporal.Instant {
  const { when } = slide;
  if (when.kind !== 'weekly') return start;
  const day = start.toZonedDateTimeISO(zone).toPlainDate();
  const to = Temporal.PlainTime.from(when.to);
  const next = Temporal.PlainTime.compare(to, Temporal.PlainTime.from(when.from)) <= 0;
  return (next ? day.add({ days: 1 }) : day)
    .toZonedDateTime({ timeZone: zone, plainTime: to })
    .toInstant();
}

/**
 * When a slide is on the site by its times within `[from, to)`: always, its dates, or its weekly
 * hours inside its window. Empty for an offer slide (its offer decides) and for no zone with a
 * weekly slide (its hours cannot be told).
 */
export function slideSpans(
  slide: SliderSlide,
  from: Temporal.Instant,
  to: Temporal.Instant,
  zone: string | null,
): TimeSpan[] {
  if (slide.when.kind === 'offer') return [];
  const start = max(from, slideStartOf(slide) ?? from);
  const end = min(to, slideEndOf(slide) ?? to);
  if (!before(start, end)) return [];
  if (slide.when.kind !== 'weekly') return [{ start, end }];
  if (zone === null) return [];
  // A slot that started before `start` and still runs: from the day before.
  const slots = weeklyStarts(slide, start.subtract({ hours: 48 }), end, zone).map((at) => ({
    start: max(at, start),
    end: min(slotEnd(slide, at, zone), end),
  }));
  return joinedSpans(slots.filter((span) => before(span.start, span.end)));
}

/**
 * What the offer an offer slide follows does now, as its owner answers it (PR 1.5). `waiting`: a
 * product with no special now (the slide comes back by itself with the next one); `held`: the offer
 * exists but buyers cannot use it now (paused, promotions or the first-order discount off, or the
 * GST ruling of platform-funded offers); `unknown`: the owner did not answer.
 */
export type SlideOfferState = 'live' | 'scheduled' | 'waiting' | 'ended' | 'held' | 'unknown';

/**
 * What a slide of the published version does now. `standby`: the fallback slide while another one
 * is shown; `unknown`: the owner of its target or of its offer did not answer, so it is hidden;
 * `offer-waiting`, `offer-ended`, `offer-held`: an offer slide hidden by its offer (see
 * {@link SlideOfferState}).
 */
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

const OFFER_STATUS: Readonly<Record<SlideOfferState, SlideSiteStatus>> = {
  live: 'live',
  scheduled: 'scheduled',
  waiting: 'offer-waiting',
  ended: 'offer-ended',
  held: 'offer-held',
  unknown: 'unknown',
};

/**
 * The status of every slide, by id. `off`: the slides switched off; `links`: by slide id;
 * `offers`: by {@link slideOfferKey} (an offer that is not in it is `unknown`).
 */
export function slideStatuses(
  document: SliderDocument,
  off: ReadonlySet<string>,
  links: ReadonlyMap<string, SliderLinkStatus>,
  now: Temporal.Instant,
  offers: ReadonlyMap<string, SlideOfferState> = new Map(),
  /** The Market's IANA zone, for weekly hours; null: weekly slides are `unknown` (hidden). */
  zone: string | null = null,
): ReadonlyMap<string, SlideSiteStatus> {
  const statuses = new Map(
    document.slides.map((slide): [string, SlideSiteStatus] => {
      const link = slide.target === null ? 'live' : (links.get(slide.id) ?? 'unknown');
      if (slideHasEnded(slide, now)) return [slide.id, 'ended'];
      if (link === 'unknown') return [slide.id, 'unknown'];
      if (link !== 'live') return [slide.id, 'link-problem'];
      if (off.has(slide.id)) return [slide.id, 'off'];
      const offer = slideOfferOf(slide);
      if (offer !== null) {
        return [slide.id, OFFER_STATUS[offers.get(slideOfferKey(offer)) ?? 'unknown']];
      }
      if (!hasStarted(slide, now)) return [slide.id, 'scheduled'];
      // Between two of its weekly hours a slide waits for the next one, as a scheduled one does.
      const hours = inWeeklyHours(slide, now, zone);
      if (hours === null) return [slide.id, 'unknown'];
      return [slide.id, hours ? 'live' : 'scheduled'];
    }),
  );
  const fallback = document.fallbackSlideId;
  if (
    fallback !== null &&
    statuses.get(fallback) === 'live' &&
    [...statuses].some(([id, status]) => id !== fallback && status === 'live')
  ) {
    statuses.set(fallback, 'standby');
  }
  return statuses;
}

/**
 * Whether more than the allowed number of slides would be on the site at one moment from now on:
 * the slides that are switched on, without the fallback. The count only grows when one starts: at
 * now, at a window's start, or at the start of a weekly slide's hours. Weekly hours repeat every
 * week, so the hours starting within eight days of now and of each window's start or end are
 * enough to meet every mix. `zone`: the Market's; without one a weekly slide counts for its whole
 * window (never fewer than the truth).
 */
export function tooManyLive(
  document: SliderDocument,
  off: ReadonlySet<string>,
  now: Temporal.Instant,
  zone: string | null = null,
): boolean {
  const limit = liveLimitOf(document.view);
  const counted = document.slides.filter(
    (slide) =>
      slide.id !== document.fallbackSlideId && !off.has(slide.id) && !slideHasEnded(slide, now),
  );
  if (counted.length <= limit) return false;
  // The moments that matter: now and every later start or end, each once; a weekly slide repeats
  // within a week, so 8 days after each of them covers every hour it can add (Mohammad, PR 3.1).
  const edges = [
    now,
    ...counted.flatMap((slide) =>
      [slideStartOf(slide), slideEndOf(slide)].filter(
        (at): at is Temporal.Instant => at !== null && Temporal.Instant.compare(at, now) > 0,
      ),
    ),
  ];
  const windows = joinedSpans(
    edges.map((edge) => ({ start: edge, end: edge.add({ hours: 24 * 8 }) })),
  );
  // Each slide's on-spans inside those windows, built once; then one sweep counts them.
  const events: { at: Temporal.Instant; by: 1 | -1 }[] = [];
  for (const slide of counted) {
    const timed = slide.when.kind === 'weekly' && zone !== null;
    for (const window of windows) {
      const spans = timed
        ? slideSpans(slide, window.start, window.end, zone)
        : // An offer slide, and a weekly slide without a zone, count for their whole window: never
          // fewer than the truth.
          slideSpans({ ...slide, when: windowOnly(slide.when) }, window.start, window.end, zone);
      for (const span of spans) events.push({ at: span.start, by: 1 }, { at: span.end, by: -1 });
    }
  }
  // An end at the same moment as a start comes first: a span does not hold its end.
  events.sort((a, b) => Temporal.Instant.compare(a.at, b.at) || a.by - b.by);
  let running = 0;
  for (const event of events) {
    running += event.by;
    if (running > limit) return true;
  }
  return false;
}

/** A slide's times as plain dates: its own window, without hours or an offer. */
const windowOnly = (when: SlideWhen): SlideWhen =>
  when.kind === 'weekly' || when.kind === 'dates'
    ? { kind: 'dates', startsAt: when.startsAt, endsAt: when.endsAt }
    : { kind: 'always' };

/**
 * The slides of a document that a page shows (PR 3.1): a slide limited to categories or stores is
 * kept only on the page of such a category (`categoryPath`: the page's category and every one above
 * it) or of such a store. The fallback slide is kept only when it is.
 */
export function slidesForPage(
  document: SliderDocument,
  page: { readonly categoryPath: readonly string[]; readonly sellerId: string | null },
): SliderDocument {
  const path = new Set(page.categoryPath);
  const slides = document.slides.filter(({ show }) => {
    if (show.categories.length === 0 && show.sellers.length === 0) return true;
    return (
      show.categories.some((id) => path.has(id)) ||
      (page.sellerId !== null && show.sellers.includes(page.sellerId))
    );
  });
  if (slides.length === document.slides.length) return document;
  const kept = new Set(slides.map((slide) => slide.id));
  return {
    ...document,
    fallbackSlideId:
      document.fallbackSlideId !== null && kept.has(document.fallbackSlideId)
        ? document.fallbackSlideId
        : null,
    slides,
  };
}

/** Whether any slide of the document is limited to categories or stores. */
export const sliderHasPlaceLimits = (document: SliderDocument): boolean =>
  document.slides.some(({ show }) => show.categories.length > 0 || show.sellers.length > 0);
