// The newer formats of the uploaded pictures of the buyer site (slides, the popup, a store's logo
// and banner). The API writes each picture as JPEG, WebP and AVIF (`<size>`, `<size>.webp`,
// `<size>.avif`); the page offers the newer ones in a `<picture>` ahead of the JPEG `<img>`, so a
// browser takes the lightest it knows and any other keeps the JPEG. A picture made before those
// formats existed is answered with its JPEG for the `.webp` and `.avif` names, so a source never
// breaks the image.

/** One `<source>` of a `<picture>`: the MIME type and the `srcset` of that format. */
export interface PictureSource {
  readonly type: 'image/avif' | 'image/webp';
  readonly srcSet: string;
}

/** What a `<picture>` needs besides the `<img>`'s own `src`. */
export interface PictureSet {
  /** `srcset` of the JPEG `<img>` over the sizes the API stores; absent for one size. */
  readonly srcSet?: string;
  /** The `sizes` attribute that goes with a width-based `srcSet` and `sources`. */
  readonly sizes?: string;
  /** The same pictures in the newer formats, best first (AVIF, then WebP). */
  readonly sources: readonly PictureSource[];
}

const FORMATS = [
  ['avif', 'image/avif'],
  ['webp', 'image/webp'],
] as const;

/** The widths the slide pipeline makes of the wide picture: `desktop-small` and `desktop`. */
const SLIDE_SMALL_WIDTH = 960;
const SLIDE_LARGE_WIDTH = 1920;
const DESKTOP_SUFFIX = '/desktop';

/**
 * The set of an uploaded slide or popup picture, from the checked API path of its wide picture
 * (`/storefront/slide-images/<market>/<id>/desktop`) on the media origin: the two stored widths in
 * each format. The caller has already checked the path and the origin.
 */
export function librarySet(
  mediaOrigin: string,
  desktopPath: string,
  sizes: string,
): PictureSet | undefined {
  if (!desktopPath.endsWith(DESKTOP_SUFFIX)) return undefined;
  const base = `${mediaOrigin}${desktopPath.slice(0, -DESKTOP_SUFFIX.length)}`;
  const srcSetOf = (suffix: '' | '.avif' | '.webp') =>
    `${base}/desktop-small${suffix} ${SLIDE_SMALL_WIDTH}w, ${base}/desktop${suffix} ${SLIDE_LARGE_WIDTH}w`;
  return {
    srcSet: srcSetOf(''),
    sizes,
    sources: FORMATS.map(([format, type]) => ({ type, srcSet: srcSetOf(`.${format}`) })),
  };
}

const MOBILE_SUFFIX = '/mobile';
/** The widths of the tall (4:5) sizes: `mobile-small` and `mobile`. */
const TALL_SMALL_WIDTH = 400;
const TALL_LARGE_WIDTH = 800;

/**
 * The set of the tall picture of an uploaded library image, from the checked API path of its
 * `mobile` size: the two stored widths in each format. The caller has already checked the path.
 */
export function tallSet(
  mediaOrigin: string,
  mobilePath: string,
  sizes: string,
): PictureSet | undefined {
  if (!mobilePath.endsWith(MOBILE_SUFFIX)) return undefined;
  const base = `${mediaOrigin}${mobilePath.slice(0, -MOBILE_SUFFIX.length)}`;
  const srcSetOf = (suffix: '' | '.avif' | '.webp') =>
    `${base}/mobile-small${suffix} ${TALL_SMALL_WIDTH}w, ${base}/mobile${suffix} ${TALL_LARGE_WIDTH}w`;
  return {
    srcSet: srcSetOf(''),
    sizes,
    sources: FORMATS.map(([format, type]) => ({ type, srcSet: srcSetOf(`.${format}`) })),
  };
}

const POPUP_SUFFIX = '/popup';
/** `popup-small` is at most this wide; `popup` is as wide as its upload, up to 1200. */
const POPUP_SMALL_WIDTH = 600;

/**
 * The set of the designed picture of a picture-only popup, from the checked API path of its `popup`
 * size and the width it is stored at: both sizes in each format. It is wider than high, or square.
 */
export function popupSet(
  mediaOrigin: string,
  popupPath: string,
  width: number,
  sizes: string,
): PictureSet | undefined {
  if (!popupPath.endsWith(POPUP_SUFFIX)) return undefined;
  const base = `${mediaOrigin}${popupPath}`;
  const srcSetOf = (suffix: '' | '.avif' | '.webp') =>
    `${base}-small${suffix} ${Math.min(POPUP_SMALL_WIDTH, width)}w, ${base}${suffix} ${width}w`;
  return {
    srcSet: srcSetOf(''),
    sizes,
    sources: FORMATS.map(([format, type]) => ({ type, srcSet: srcSetOf(`.${format}`) })),
  };
}

/** The newer formats of a store picture the buyer site serves at `src` (`/s/<slug>/images/<id>/<size>`). */
export function storeSources(src: string): readonly PictureSource[] {
  return FORMATS.map(([format, type]) => ({ type, srcSet: `${src}.${format}` }));
}
