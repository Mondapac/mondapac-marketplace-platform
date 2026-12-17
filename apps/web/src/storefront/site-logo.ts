// The site logo the admin chose (`GET storefront/appearance`, storefront module, Appearance tab).
// The API names each picture by its id and the paths of its stored sizes; this reads the answer
// again before it reaches a page. A picture is accepted only as the exact paths of that id's sizes
// (`/storefront/site-logo-images/<market>/<id>/<size>[.webp|.avif]`) and is built on the media
// origin, so a bad answer shows the built-in leaf icon and store name, never a stray address.

/** One `<picture>`: the PNG `<img>` (1x and 2x) and the newer formats ahead of it. */
export interface SiteLogoPicture {
  /** The PNG at 1x; the fallback `src`. */
  readonly src: string;
  /** `srcset` of the PNG: the small size at 1x, the large at 2x. */
  readonly srcSet: string;
  readonly sources: readonly {
    readonly type: 'image/avif' | 'image/webp';
    readonly srcSet: string;
  }[];
  /** The intrinsic shape of the larger size, so the page reserves its space. */
  readonly width: number;
  readonly height: number;
}

/** What the header and footer show. Absent pictures fall back as the shell decides. */
export interface SiteLogo {
  readonly main: SiteLogoPicture | null;
  /** The square phone mark; null: the phone shows the main logo. */
  readonly mark: SiteLogoPicture | null;
  /** The footer's own logo; null: the footer shows the main logo. */
  readonly footer: SiteLogoPicture | null;
  /** The text read instead of the picture; null: the store name. */
  readonly altText: string | null;
}

export const NO_SITE_LOGO: SiteLogo = { main: null, mark: null, footer: null, altText: null };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(
  `^/storefront/site-logo-images/[A-Z]{2}/(${UUID})/(h40|h80|m32|m64)(\\.webp|\\.avif)?$`,
  'u',
);

type SizeName = 'h40' | 'h80' | 'm32' | 'm64';

/** The picture's path when it is exactly that id's size in that format, else undefined. */
function pathOf(value: unknown, id: string, size: SizeName, suffix: '' | '.webp' | '.avif') {
  if (typeof value !== 'string') return undefined;
  const match = PATH.exec(value);
  if (match === null || match[1] !== id || match[2] !== size || (match[3] ?? '') !== suffix) {
    return undefined;
  }
  return value;
}

function pictureOf(
  value: unknown,
  sizes: readonly [SizeName, SizeName],
  mediaOrigin: string,
): SiteLogoPicture | null {
  if (!isObject(value)) return null;
  const { imageId, width, height } = value;
  if (typeof imageId !== 'string' || !new RegExp(`^${UUID}$`, 'u').test(imageId)) return null;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if ((width as number) < 1 || (height as number) < 1 || (width as number) > 4000) return null;
  if ((height as number) > 4000 || !isObject(value.sizes)) return null;
  const [small, large] = sizes;
  const at = (size: SizeName) => (isObject(value.sizes) ? value.sizes[size] : undefined);
  const smallSet = at(small);
  const largeSet = at(large);
  if (!isObject(smallSet) || !isObject(largeSet)) return null;
  const formats = [
    ['', 'png'],
    ['.webp', 'webp'],
    ['.avif', 'avif'],
  ] as const;
  const built: Record<string, string> = {};
  for (const [suffix, key] of formats) {
    const a = pathOf(smallSet[key], imageId, small, suffix);
    const b = pathOf(largeSet[key], imageId, large, suffix);
    if (a === undefined || b === undefined) return null;
    built[key] = `${mediaOrigin}${a} 1x, ${mediaOrigin}${b} 2x`;
  }
  const png = pathOf(smallSet.png, imageId, small, '');
  if (png === undefined) return null;
  return {
    src: `${mediaOrigin}${png}`,
    srcSet: built.png!,
    sources: [
      { type: 'image/avif', srcSet: built.avif! },
      { type: 'image/webp', srcSet: built.webp! },
    ],
    width: width as number,
    height: height as number,
  };
}

/**
 * The site logo of an API answer (`{ logo: {...} }`) on the media origin. Anything not well
 * formed, or no media origin, gives no logo; a slot that is not well formed alone is dropped.
 */
export function siteLogoOf(body: unknown, mediaOrigin: string | null): SiteLogo {
  if (mediaOrigin === null || !isObject(body) || !isObject(body.logo)) return NO_SITE_LOGO;
  const { logo } = body;
  const main = pictureOf(logo.main, ['h40', 'h80'], mediaOrigin);
  if (main === null) return NO_SITE_LOGO;
  const alt = typeof logo.altText === 'string' ? logo.altText.trim() : '';
  return {
    main,
    mark: pictureOf(logo.mark, ['m32', 'm64'], mediaOrigin),
    footer: pictureOf(logo.footer, ['h40', 'h80'], mediaOrigin),
    altText: alt === '' || alt.length > 125 ? null : alt,
  };
}
