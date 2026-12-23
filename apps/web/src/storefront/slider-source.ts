import { isObject } from './checks.ts';
import { widePictureOf } from './module-pictures.ts';
import { ALT_MAX, BODY_MAX, CTA_MAX, plainText, sitePath, TITLE_MAX } from './slides.ts';
import type { SliderSlide, SliderView } from './types.ts';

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
  const picture = widePictureOf(image, media, style !== 'picture-only');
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
