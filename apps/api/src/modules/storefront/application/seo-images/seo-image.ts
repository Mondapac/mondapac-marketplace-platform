import type { Id } from '@mondapac/shared-kernel';

// The images of the SEO tab (SEO tab, phase 1): the default share image and the site icon. Both are
// uploaded once, decoded and written again by the shared image pipeline (the upload is never kept),
// and served without a session by an unguessable id.

/** What an upload is for. */
export const SEO_IMAGE_KINDS = ['share', 'icon'] as const;
export type SeoImageKind = (typeof SEO_IMAGE_KINDS)[number];

/** The stored files of an image: the share picture, or the site icon set. */
export const SEO_IMAGE_SIZES = [
  'share',
  'favicon-ico',
  'icon-48',
  'icon-96',
  'apple-180',
  'icon-192',
  'icon-512',
  'maskable-512',
] as const;
export type SeoImageSize = (typeof SEO_IMAGE_SIZES)[number];

/** The sizes of an icon, in the order they are stored. */
export const SITE_ICON_SIZES = SEO_IMAGE_SIZES.filter(
  (size): size is Exclude<SeoImageSize, 'share'> => size !== 'share',
);

/** The file names a site icon is served under, and the size each one is. */
export const SITE_ICON_FILES: Readonly<Record<string, Exclude<SeoImageSize, 'share'>>> =
  Object.freeze({
    'favicon.ico': 'favicon-ico',
    'icon-48.png': 'icon-48',
    'icon-96.png': 'icon-96',
    'apple-180.png': 'apple-180',
    'icon-192.png': 'icon-192',
    'icon-512.png': 'icon-512',
    'maskable-512.png': 'maskable-512',
  });

/** The content type of a stored file: set by code from its size, never from the upload. */
export function seoImageContentType(
  size: SeoImageSize,
): 'image/jpeg' | 'image/x-icon' | 'image/png' {
  return size === 'share' ? 'image/jpeg' : size === 'favicon-ico' ? 'image/x-icon' : 'image/png';
}

/** The share picture: 1200 x 630, written as JPEG; the least upload that fills it. */
export const SHARE_IMAGE = Object.freeze({ width: 1200, height: 630 });
export const MAX_SHARE_UPLOAD_BYTES = 5 * 1024 * 1024;

/** The site icon upload: a square picture of at least 512 pixels, at most 2 MiB. */
export const MIN_ICON_SIDE = 512;
export const MAX_ICON_UPLOAD_BYTES = 2 * 1024 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True for the id form of an uploaded SEO image (a settings `ref` of any other form is a ready-made key). */
export function isSeoImageId(value: string): value is Id<'SeoImage'> {
  return UUID.test(value);
}

export function isSeoImageSize(value: string): value is SeoImageSize {
  return (SEO_IMAGE_SIZES as readonly string[]).includes(value);
}

/** The object key of one file: built by code from the id and a closed size (a CHECK says the same). */
export function seoImageObjectKey(imageId: Id<'SeoImage'>, size: SeoImageSize): string {
  return `seo-images/${imageId}/${size}`;
}

/** The public path of the share picture, built by code. The Market is in the path (an `<img>` cannot send `x-market-id`). */
export function shareImagePath(marketId: string, imageId: string): string {
  return `/storefront/seo-images/${marketId}/${imageId}/share`;
}

/** The public path of one site icon file; `version` is the id of the icon image, so a new icon is a new URL. */
export function siteIconPath(marketId: string, version: string, file: string): string {
  return `/storefront/site-icons/${marketId}/${version}/${file}`;
}

/** Deletes objects one by one; a failure leaves an unreachable object, never an error to the caller. */
export async function removeSeoObjects(
  store: { delete(key: string): Promise<void> },
  keys: readonly string[],
): Promise<void> {
  await Promise.all(keys.map((key) => store.delete(key).catch(() => undefined)));
}
