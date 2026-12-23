import { isObject } from './checks.ts';
import { tallPictureOf, widePictureOf, type WidePicture } from './module-pictures.ts';
import { ALT_MAX, BODY_MAX, CTA_MAX, plainText, sitePath, TITLE_MAX } from './slides.ts';
import type { SliderSlide, SliderView } from './types.ts';

// The sliders a page answer carries (`page.sliders`, slider design v5, PR 1.2), checked. The answer
// is untrusted data like every other read: texts are plain text, a link is a site path, a picture
// is one of ours. The API has already left out every slide that is not shown now; a slide that
// fails a check here is dropped on its own, and a slider with no slide left is not drawn at all.

const LABEL_MAX = 40;
/** At most this many slides are on the site at one moment (the API refuses more). */
const MAX_SLIDES = 8;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const STYLES = ['beside', 'over', 'picture-only'] as const;
const SIDES = ['start', 'center', 'end'] as const;
const BACKGROUNDS = ['plain', 'soft', 'brand', 'dark'] as const;
const HEIGHTS = ['low', 'medium', 'high'] as const;
const INDICATORS = ['dots', 'titles', 'counter'] as const;
const AUTOPLAY = ['off', 'desktop', 'everywhere'] as const;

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
        }),
    ...(headline === undefined ? {} : { headline }),
    ...(href === undefined ? {} : { href }),
    sponsored: raw.sponsored,
  };
}

function sliderOf(raw: unknown, media: string | null): SliderView | null {
  // `hero` is the only view this site draws; a later one is left out until it is built here.
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id) || raw.view !== 'hero') {
    return null;
  }
  const display = isObject(raw.display) ? raw.display : {};
  const slides = new Map<string, SliderSlide>();
  for (const entry of Array.isArray(raw.slides) ? (raw.slides as unknown[]) : []) {
    if (slides.size >= MAX_SLIDES) break;
    const slide = slideOf(entry, media);
    if (slide !== null && !slides.has(slide.id)) slides.set(slide.id, slide);
  }
  if (slides.size === 0) return null;
  const { seconds } = display;
  return {
    id: raw.id,
    height: oneOf(display.height, HEIGHTS) ?? 'medium',
    indicator: oneOf(display.indicator, INDICATORS) ?? 'dots',
    // Anything unclear stands still.
    autoplay: oneOf(display.autoplay, AUTOPLAY) ?? 'off',
    seconds: typeof seconds === 'number' && seconds >= 5 && seconds <= 10 ? seconds : 7,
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
