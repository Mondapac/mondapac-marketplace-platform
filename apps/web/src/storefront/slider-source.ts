import { isObject } from './checks.ts';
import { tallPictureOf, widePictureOf, type WidePicture } from './module-pictures.ts';
import { ALT_MAX, BODY_MAX, CTA_MAX, plainText, sitePath, TITLE_MAX } from './slides.ts';
import type { SlideOfferLine, SliderSlide, SliderView } from './types.ts';

// The sliders a page answer carries (`page.sliders`, slider design v5, PR 1.2), checked. The answer
// is untrusted data like every other read: texts are plain text, a link is a site path, a picture
// is one of ours. The API has already left out every slide that is not shown now; a slide that
// fails a check here is dropped on its own, and a slider with no slide left is not drawn at all.

const LABEL_MAX = 40;
/** The section title of a Peek or Cards slider. */
const HEADING_MAX = 60;
/** At most this many slides are on the site at one moment (the API refuses more). */
const MAX_SLIDES = { hero: 8, peek: 8, cards: 12 } as const;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const STYLES = ['beside', 'over', 'picture-only'] as const;
const SIDES = ['start', 'center', 'end'] as const;
const BACKGROUNDS = ['plain', 'soft', 'brand', 'dark'] as const;
const HEIGHTS = ['low', 'medium', 'high'] as const;
const INDICATORS = ['dots', 'titles', 'counter'] as const;
const AUTOPLAY = ['off', 'desktop', 'everywhere'] as const;
const VIEWS = ['hero', 'peek', 'cards'] as const;
const SHAPES = ['portrait', 'square', 'landscape', 'round'] as const;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((entry) => entry === value);

/** A text that may be missing: undefined when it is, null when it is there but fails its check. */
const optional = (value: unknown, max: number): string | undefined | null =>
  value === null || value === undefined ? undefined : (plainText(value, max) ?? null);

type Focus = { readonly x: number; readonly y: number };

/** A focus in whole percent, or undefined for anything else (the centre is then used). */
function focusOf(raw: unknown): Focus | undefined {
  if (!isObject(raw)) return undefined;
  const inside = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
  return inside(raw.x) && inside(raw.y) ? { x: raw.x, y: raw.y } : undefined;
}

/**
 * The slide's own phone picture (PR 2.2): the tall size of another upload, which wins over the tall
 * size of the main one. Only a library picture with its tall size is taken.
 */
function withPhonePicture(
  picture: WidePicture | undefined,
  raw: unknown,
  media: string | null,
): { picture: WidePicture | undefined; phoneFocus: Focus | undefined } {
  if (picture === undefined || !isObject(raw) || typeof raw.mobileUrl !== 'string') {
    return { picture, phoneFocus: undefined };
  }
  const phone = tallPictureOf({ ...raw, alt: picture.alt }, media);
  if (phone === undefined) return { picture, phoneFocus: undefined };
  return { picture: { ...picture, phone }, phoneFocus: focusOf(raw.focus) };
}

const AMOUNT = /^[0-9]{1,15}$/u;
const CURRENCY = /^[A-Z]{3}$/u;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/u;
const ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/u;
const AUDIENCES = ['everyone', 'first-order', 'returning'] as const;

/** An ISO instant that is a real moment (not 2026-99-99). */
const isInstant = (text: string): boolean => INSTANT.test(text) && !Number.isNaN(Date.parse(text));
/** An IANA zone this runtime knows, so the end is written in it and never as raw text. */
function isZone(text: string): boolean {
  if (!ZONE.test(text)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: text });
    return true;
  } catch {
    return false;
  }
}

/** An amount of the answer: minor units as a decimal string, or null when it is not one. */
function moneyOf(raw: unknown): { amount: number; currency: string } | null {
  if (!isObject(raw) || typeof raw.amount !== 'string' || typeof raw.currency !== 'string') {
    return null;
  }
  if (!AMOUNT.test(raw.amount) || !CURRENCY.test(raw.currency)) return null;
  return { amount: Number(raw.amount), currency: raw.currency };
}
const optionalMoney = (raw: unknown) => (raw === null ? null : (moneyOf(raw) ?? undefined));

/**
 * The offer line of a slide (PR 1.5), checked like the rest: anything unclear leaves the line out and
 * keeps the slide, which the server shows only while its offer runs.
 */
export function offerLineOf(raw: unknown): SlideOfferLine | undefined {
  if (!isObject(raw)) return undefined;
  const endsAt = raw.endsAt === null ? null : raw.endsAt;
  if (endsAt !== null && (typeof endsAt !== 'string' || !isInstant(endsAt))) return undefined;
  if (typeof raw.timeZone !== 'string' || !isZone(raw.timeZone)) return undefined;
  const shared = { endsAt, timeZone: raw.timeZone };
  if (raw.kind === 'price') {
    const price = moneyOf(raw.price);
    const was = optionalMoney(raw.was);
    if (price === null || was === undefined || typeof raw.from !== 'boolean') return undefined;
    // A price without tax is never shown to a buyer without its tax (as the home cards).
    if (raw.taxInclusive !== true) return undefined;
    // The was price is shown only above the price, in its currency.
    const shownWas =
      was !== null && was.currency === price.currency && was.amount > price.amount ? was : null;
    return { kind: 'price', price, was: shownWas, from: raw.from, ...shared };
  }
  if (raw.kind !== 'reward' || !isObject(raw.reward)) return undefined;
  const { reward } = raw;
  let shown: Extract<SlideOfferLine, { kind: 'reward' }>['reward'];
  if (reward.kind === 'percent') {
    const { bps } = reward;
    if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 1 || bps > 10_000) {
      return undefined;
    }
    shown = { kind: 'percent', bps };
  } else {
    const amount = reward.kind === 'fixed' ? moneyOf(reward.amount) : null;
    if (amount === null) return undefined;
    shown = { kind: 'fixed', amount };
  }
  const cap = optionalMoney(raw.cap);
  const minSpend = optionalMoney(raw.minSpend);
  const audience = oneOf(raw.audience, AUDIENCES);
  const flags = [raw.oncePerCustomer, raw.limitedAreas, raw.limitedItems];
  if (cap === undefined || minSpend === undefined || audience === undefined) return undefined;
  const days = raw.returningMinDays;
  const returningMinDays =
    audience === 'returning' &&
    typeof days === 'number' &&
    Number.isInteger(days) &&
    days > 0 &&
    days <= 3650
      ? days
      : null;
  if (
    days !== null &&
    days !== undefined &&
    returningMinDays === null &&
    audience === 'returning'
  ) {
    return undefined;
  }
  if (flags.some((flag) => typeof flag !== 'boolean')) return undefined;
  return {
    kind: 'reward',
    reward: shown,
    cap,
    minSpend,
    audience,
    returningMinDays,
    oncePerCustomer: raw.oncePerCustomer === true,
    limitedAreas: raw.limitedAreas === true,
    limitedItems: raw.limitedItems === true,
    ...shared,
  };
}

function slideOf(raw: unknown, media: string | null): SliderSlide | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  let style = oneOf(raw.style, STYLES);
  const textSide = oneOf(raw.textSide, SIDES);
  const background = oneOf(raw.background, BACKGROUNDS);
  if (style === undefined || textSide === undefined || background === undefined) return null;
  if (typeof raw.sponsored !== 'boolean') return null;
  const label = optional(raw.label, LABEL_MAX);
  const headline = optional(raw.headline, TITLE_MAX);
  const text = optional(raw.text, BODY_MAX);
  const buttonLabel = optional(raw.buttonLabel, CTA_MAX);
  const href = raw.href === null || raw.href === undefined ? undefined : sitePath(raw.href);
  if (label === null || headline === null || text === null || buttonLabel === null) return null;
  if (raw.href !== null && raw.href !== undefined && href === undefined) return null;
  // Drawn with the slide's words: a picture-only slide says its offer in its picture.
  const offer = raw.offer === null || raw.offer === undefined ? undefined : offerLineOf(raw.offer);
  const image = isObject(raw.image) ? raw.image : undefined;
  if (typeof image?.alt === 'string' && image.alt.length > ALT_MAX) return null;
  const own = withPhonePicture(
    widePictureOf(image, media, style !== 'picture-only'),
    image?.phone,
    media,
  );
  const { picture } = own;
  const focus = picture === undefined ? undefined : focusOf(image?.focus);
  const phoneFocus = picture === undefined ? undefined : own.phoneFocus;
  if (style === 'picture-only') {
    // Its message is in the picture: nothing to show without it or its description.
    if (picture === undefined) return null;
  } else {
    if (headline === undefined) return null;
    // A picture that cannot be drawn leaves the text on the slide's own colour.
    if (picture === undefined) style = 'beside';
  }
  return {
    id: raw.id,
    style,
    textSide,
    background,
    ...(picture === undefined ? {} : { picture }),
    ...(focus === undefined ? {} : { focus }),
    ...(phoneFocus === undefined ? {} : { phoneFocus }),
    ...(style === 'picture-only'
      ? {}
      : {
          ...(label === undefined ? {} : { label }),
          ...(text === undefined ? {} : { text }),
          ...(buttonLabel === undefined || href === undefined ? {} : { buttonLabel }),
          ...(offer === undefined ? {} : { offer }),
        }),
    ...(headline === undefined ? {} : { headline }),
    ...(href === undefined ? {} : { href }),
    // An unknown device is every screen: a slide is never lost to a value this site does not know.
    ...(raw.device === 'phone' || raw.device === 'desktop' ? { device: raw.device } : {}),
    sponsored: raw.sponsored,
  };
}

/** The title and See all link of a Peek or Cards slider; each part that fails a check is left out. */
function headingOf(raw: unknown): SliderView['heading'] {
  if (!isObject(raw)) return undefined;
  const title = raw.title === null ? undefined : plainText(raw.title, HEADING_MAX);
  const href = raw.href === null ? undefined : sitePath(raw.href);
  if (title === undefined && href === undefined) return undefined;
  return {
    ...(title === undefined ? {} : { title }),
    ...(href === undefined ? {} : { href }),
  };
}

function sliderOf(raw: unknown, media: string | null): SliderView | null {
  // A view this site does not know is left out until it is built here.
  const view = isObject(raw) ? oneOf(raw.view, VIEWS) : undefined;
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id) || view === undefined) {
    return null;
  }
  const display = isObject(raw.display) ? raw.display : {};
  const slides = new Map<string, SliderSlide>();
  for (const entry of Array.isArray(raw.slides) ? (raw.slides as unknown[]) : []) {
    if (slides.size >= MAX_SLIDES[view]) break;
    const slide = slideOf(entry, media);
    if (slide !== null && !slides.has(slide.id)) slides.set(slide.id, slide);
  }
  if (slides.size === 0) return null;
  const { seconds, cardsPerView } = display;
  const heading = view === 'hero' ? undefined : headingOf(raw.heading);
  return {
    id: raw.id,
    view,
    height: oneOf(display.height, HEIGHTS) ?? 'medium',
    indicator: oneOf(display.indicator, INDICATORS) ?? 'dots',
    // Anything unclear stands still, and only a Hero slider ever moves by itself.
    autoplay: view === 'hero' ? (oneOf(display.autoplay, AUTOPLAY) ?? 'off') : 'off',
    seconds: typeof seconds === 'number' && seconds >= 5 && seconds <= 10 ? seconds : 7,
    cardsPerView:
      typeof cardsPerView === 'number' && Number.isInteger(cardsPerView)
        ? Math.min(6, Math.max(2, cardsPerView))
        : 4,
    cardShape: oneOf(display.cardShape, SHAPES) ?? 'square',
    ...(heading === undefined ? {} : { heading }),
    slides: [...slides.values()],
  };
}

/** The sliders of a page answer by id; empty for any other shape. */
export function slidersOf(body: unknown, media: string | null): ReadonlyMap<string, SliderView> {
  const page = isObject(body) && isObject(body.page) ? body.page : {};
  const sliders = new Map<string, SliderView>();
  for (const raw of Array.isArray(page.sliders) ? (page.sliders as unknown[]) : []) {
    const slider = sliderOf(raw, media);
    if (slider !== null) sliders.set(slider.id, slider);
  }
  return sliders;
}
