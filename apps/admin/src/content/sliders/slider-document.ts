import { SHOW_EVERYWHERE } from './slider-types.ts';
import type {
  Slide,
  SliderDocument,
  SliderLimits,
  SlidePicture,
  SlideTarget,
  SliderView,
  SliderViewKind,
} from './slider-types.ts';

// Editing a slider document without changing the original, and the API's checks made here only to
// save a round trip (the API stays the judge). Pure.

export type SliderCode =
  'too-long' | 'markup' | 'url' | 'required' | 'before-start' | 'not-found' | 'size' | 'invalid';
/** A problem by its place in the document (`slides[1].headline`). */
export type SliderErrors = Readonly<Record<string, SliderCode>>;

/**
 * A version 7 UUID (the time, then random bits), the only kind the API takes for a slide. Exported
 * for its spec.
 */
export const newSlideId = (now = Date.now()): string => {
  const time = now.toString(16).padStart(12, '0');
  // The random part and the variant of a version 4 UUID are laid out as version 7 needs them.
  return [time.slice(0, 8), time.slice(8), `7${crypto.randomUUID().slice(15)}`].join('-');
};

export const newSlide = (): Slide => ({
  id: newSlideId(),
  style: 'beside',
  textSide: 'start',
  background: 'soft',
  picture: null,
  label: null,
  headline: null,
  text: null,
  buttonLabel: null,
  target: null,
  when: { kind: 'always' },
  show: SHOW_EVERYWHERE,
  sponsored: false,
});

/**
 * The document shown another way. Peek and Cards never move by themselves and a Peek slider is
 * never high (the API refuses both), so those settings follow the view; the slides stay.
 */
export function withView(document: SliderDocument, view: SliderViewKind): SliderDocument {
  const { display } = document;
  return {
    ...document,
    view,
    display: {
      ...display,
      autoplay: view === 'hero' ? display.autoplay : 'off',
      height: view === 'peek' && display.height === 'high' ? 'medium' : display.height,
    },
  };
}

/** The same slide as another one: its own id, so its own switch. */
export const copyOfSlide = (slide: Slide): Slide => ({ ...slide, id: newSlideId() });

export const patchSlide = (
  document: SliderDocument,
  id: string,
  patch: (slide: Slide) => Slide,
): SliderDocument => ({
  ...document,
  slides: document.slides.map((slide) => (slide.id === id ? patch(slide) : slide)),
});

/** Adds slides below the slide `after`; at the top for null, at the end without it. */
export const addSlides = (
  document: SliderDocument,
  added: readonly Slide[],
  after?: string | null,
): SliderDocument => {
  const index = document.slides.findIndex((slide) => slide.id === after);
  const at = after === null ? 0 : index < 0 ? document.slides.length : index + 1;
  return {
    ...document,
    slides: [...document.slides.slice(0, at), ...added, ...document.slides.slice(at)],
  };
};

export const removeSlide = (document: SliderDocument, id: string): SliderDocument => ({
  ...document,
  fallbackSlideId: document.fallbackSlideId === id ? null : document.fallbackSlideId,
  slides: document.slides.filter((slide) => slide.id !== id),
});

export function orderSlides(document: SliderDocument, ids: readonly string[]): SliderDocument {
  const known = new Map(document.slides.map((slide) => [slide.id, slide]));
  return { ...document, slides: ids.flatMap((id) => known.get(id) ?? []) };
}

export const sameDocument = (a: SliderDocument, b: SliderDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
export const sameSlide = (a: Slide | undefined, b: Slide | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
export const sameTarget = (a: SlideTarget | null, b: SlideTarget | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** A typed text as the API keeps it: trimmed, and null when nothing is left. */
const kept = (text: string | null): string | null => {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

const cleanPicture = (picture: SlidePicture | null): SlidePicture | null =>
  picture === null
    ? null
    : {
        ref: picture.ref,
        alt: kept(picture.alt),
        focus: picture.focus,
        phone: picture.phone,
        languages: picture.languages.map((entry) => ({ ...entry, alt: kept(entry.alt) })),
      };

/** The draft as it is sent. */
export const cleaned = (document: SliderDocument): SliderDocument => ({
  ...document,
  display: { ...document.display, title: kept(document.display.title) },
  slides: document.slides.map((slide) => ({
    ...slide,
    picture: cleanPicture(slide.picture),
    label: kept(slide.label),
    headline: kept(slide.headline),
    text: kept(slide.text),
    buttonLabel: kept(slide.buttonLabel),
  })),
});

// ---- checks ---------------------------------------------------------------------------------

export const TEXT_FIELDS = ['label', 'headline', 'text', 'buttonLabel'] as const;
export type TextFieldName = (typeof TEXT_FIELDS)[number];
export const lengthOf = (text: string | null): number => [...(text?.trim() ?? '')].length;

const textCode = (text: string | null, max: number): SliderCode | null =>
  lengthOf(text) > max ? 'too-long' : /[<>]/u.test(text ?? '') ? 'markup' : null;

/** The checks the API makes on a draft, by place. */
export function validate(document: SliderDocument, limits: SliderLimits): SliderErrors {
  const out: Record<string, SliderCode> = {};
  const set = (path: string, code: SliderCode | null) => {
    if (code !== null) out[path] = code;
  };
  set('display.title', textCode(document.display.title, limits.title));
  document.slides.forEach((slide, i) => {
    const at = `slides[${i}]`;
    for (const field of TEXT_FIELDS) set(`${at}.${field}`, textCode(slide[field], limits[field]));
    set(`${at}.picture.alt`, textCode(slide.picture?.alt ?? null, limits.alt));
    slide.picture?.languages.forEach((entry, n) =>
      set(`${at}.picture.languages[${n}].alt`, textCode(entry.alt, limits.alt)),
    );
    const { when } = slide;
    if (when.kind === 'dates') {
      if (when.startsAt === null && when.endsAt === null) set(`${at}.when`, 'required');
      else if (
        when.startsAt !== null &&
        when.endsAt !== null &&
        Date.parse(when.endsAt) <= Date.parse(when.startsAt)
      ) {
        set(`${at}.when.endsAt`, 'before-start');
      }
    }
    if (when.kind === 'weekly') {
      if (when.days.length === 0) set(`${at}.when.days`, 'required');
      if (when.from === when.to) set(`${at}.when.to`, 'invalid');
      if (
        when.startsAt !== null &&
        when.endsAt !== null &&
        Date.parse(when.endsAt) <= Date.parse(when.startsAt)
      ) {
        set(`${at}.when.endsAt`, 'before-start');
      }
    }
    if (when.kind === 'offer') {
      const { offer } = when;
      const empty =
        (offer.kind === 'product-special' && offer.productId === '') ||
        (offer.kind === 'promotion' && offer.id === '');
      if (empty) set(`${at}.when.offer`, 'required');
      // The fallback stands in while nothing else runs: it never waits for an offer.
      if (document.fallbackSlideId === slide.id) set(`${at}.when`, 'invalid');
    }
  });
  return out;
}

const CODES: readonly SliderCode[] = [
  'too-long',
  'markup',
  'url',
  'required',
  'before-start',
  'not-found',
  'size',
];
/** The API's problems; its paths start inside the request body (`document.slides[0]...`). */
export function mapProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
): SliderErrors {
  const out: Record<string, SliderCode> = {};
  for (const { path, code } of fields) {
    out[path.replace(/^document\.?/u, '')] ??= CODES.find((known) => known === code) ?? 'invalid';
  }
  return out;
}

/** The slide a path is in, and the place inside it (`slides[2].picture.alt`). */
export function placeOf(path: string): { readonly index: number | null; readonly field: string } {
  const match = /^slides\[(\d+)\]\.?(.*)$/u.exec(path);
  return match === null
    ? { index: null, field: path }
    : { index: Number(match[1]), field: match[2]! };
}

// ---- time -----------------------------------------------------------------------------------

/** Whether a slide's own dates put it on the site at a moment (its switch and link apart). */
export function runsAt({ when }: Slide, at: number): boolean {
  // An offer slide's times are its offer's, read by the site: here it counts as running.
  if (when.kind === 'always' || when.kind === 'offer') return true;
  return (
    (when.startsAt === null || Date.parse(when.startsAt) <= at) &&
    (when.endsAt === null || at < Date.parse(when.endsAt))
  );
}

/** The slides buyers would get of a document at a moment: the fallback only while nothing else. */
export function shownAt(
  document: SliderDocument,
  at: number,
  shows: (slide: Slide) => boolean,
): readonly Slide[] {
  const running = document.slides.filter((slide) => runsAt(slide, at) && shows(slide));
  const others = running.filter((slide) => slide.id !== document.fallbackSlideId);
  return others.length > 0 ? others : running;
}

// ---- what acts at once ----------------------------------------------------------------------

/**
 * The answer of a switch, a pause or a resume beside a draft that is being edited. What acts at
 * once is taken over. The saved draft and its version are not when another admin saved meanwhile:
 * the next save must still be refused as a conflict, not overwrite their work.
 */
export const withLiveState = (view: SliderView, next: SliderView): SliderView =>
  next.version === view.version
    ? next
    : {
        ...view,
        status: next.status,
        pausedAt: next.pausedAt,
        published: next.published,
        slides: next.slides,
      };
