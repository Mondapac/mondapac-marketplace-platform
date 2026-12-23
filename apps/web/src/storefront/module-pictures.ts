import { isObject, textOf } from './checks.ts';
import { librarySet, tallSet, type PictureSet } from './picture-set.ts';
import { PLACEHOLDER_KEYS } from './slides.ts';

// The pictures of page modules (page editor PR 2.4). A module names either one of the buyer app's
// ready-made pictures (`image.ref` is a key) or a picture of the slide library (`ref` is its id).
// For a library picture the API adds the paths of its sizes (`desktopUrl`, `mobileUrl` ...) built
// from the id; here each path is accepted only as the exact path of that id's size, on the media
// origin, so a module can never point the page at another address. A wide picture (banner, brand
// backdrop) is drawn from the desktop sizes, with the phone picture on a phone when there is one; a
// tall picture (tile, image beside text) is drawn from the 4:5 sizes.

/** One checked picture of a module. */
export interface ModulePicture {
  readonly src: string;
  readonly alt: string;
  /** The newer formats and sizes of a library picture; absent for a ready-made one. */
  readonly set?: PictureSet;
}

export interface WidePicture extends ModulePicture {
  /** A separate picture for phones (the 4:5 size of the same upload), when it has one. */
  readonly phone?: ModulePicture;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** The path of one size of the library picture `id`, or undefined when `path` is not exactly it. */
function sizePath(id: string, path: unknown, size: 'desktop' | 'mobile'): string | undefined {
  if (typeof path !== 'string') return undefined;
  const match = new RegExp(`^/storefront/slide-images/[A-Z]{2}/(${UUID})/${size}$`, 'u').exec(path);
  return match !== null && match[1] === id ? path : undefined;
}

const libraryId = (ref: unknown): string | undefined =>
  typeof ref === 'string' && new RegExp(`^${UUID}$`, 'u').test(ref) ? ref : undefined;

/** The width a module picture is drawn at, for the browser's choice among the sizes. */
const WIDE_SIZES = '(min-width: 700px) 1200px, 100vw';
const TALL_SIZES = '(min-width: 700px) 320px, 60vw';

/**
 * A wide picture (banner, backdrop, slide) of a module's `image` value, or undefined. Only a caller
 * whose picture may be decoration (a slide with its own text) takes one without a description.
 */
export function widePictureOf(
  image: unknown,
  media: string | null,
  decorationAllowed = false,
): WidePicture | undefined {
  if (!isObject(image)) return undefined;
  const alt = textOf(image.alt, 160) ?? (decorationAllowed ? '' : undefined);
  if (alt === undefined) return undefined;
  const id = libraryId(image.ref);
  if (id === undefined) {
    return typeof image.ref === 'string' && PLACEHOLDER_KEYS.has(image.ref)
      ? { src: `/placeholders/${image.ref}.jpg`, alt }
      : undefined;
  }
  const desktop = sizePath(id, image.desktopUrl, 'desktop');
  if (media === null || desktop === undefined) return undefined;
  const set = librarySet(media, desktop, WIDE_SIZES);
  const mobile = sizePath(id, image.mobileUrl, 'mobile');
  const phone =
    mobile === undefined
      ? undefined
      : { src: `${media}${mobile}`, alt, ...tallPart(media, mobile, '100vw') };
  return {
    src: `${media}${desktop}`,
    alt,
    ...(set === undefined ? {} : { set }),
    ...(phone === undefined ? {} : { phone }),
  };
}

/** A tall 4:5 picture (tile, image beside text) of a module's `image` value, or undefined. */
export function tallPictureOf(image: unknown, media: string | null): ModulePicture | undefined {
  if (!isObject(image)) return undefined;
  const alt = textOf(image.alt, 160);
  if (alt === undefined) return undefined;
  const id = libraryId(image.ref);
  if (id === undefined) {
    return typeof image.ref === 'string' && PLACEHOLDER_KEYS.has(image.ref)
      ? { src: `/placeholders/${image.ref}.jpg`, alt }
      : undefined;
  }
  const mobile = sizePath(id, image.mobileUrl, 'mobile');
  if (media !== null && mobile !== undefined) {
    return { src: `${media}${mobile}`, alt, ...tallPart(media, mobile, TALL_SIZES) };
  }
  // An upload with no tall size (a wide-only picture): the wide one, cropped by the frame.
  const desktop = sizePath(id, image.desktopUrl, 'desktop');
  if (media === null || desktop === undefined) return undefined;
  const set = librarySet(media, desktop, TALL_SIZES);
  return { src: `${media}${desktop}`, alt, ...(set === undefined ? {} : { set }) };
}

function tallPart(media: string, mobilePath: string, sizes: string): { set?: PictureSet } {
  const set = tallSet(media, mobilePath, sizes);
  return set === undefined ? {} : { set };
}
