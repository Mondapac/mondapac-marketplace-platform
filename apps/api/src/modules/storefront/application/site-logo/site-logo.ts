import type { Id } from '@mondapac/shared-kernel';
import type { LogoFormat, LogoSize } from '../../domain/site-logo';

/**
 * The object key of one rendition: built by code from the id and a closed size, never from a
 * request (a CHECK of `site_logo_renditions` says the same).
 */
export function logoObjectKey(
  imageId: Id<'SiteLogoImage'>,
  size: LogoSize,
  format: LogoFormat,
): string {
  return `site-logos/${imageId}/${size}${format === 'png' ? '' : `-${format}`}`;
}

/** The URL ending of a format: none for PNG (the default), `.webp` or `.avif` otherwise. */
const EXTENSION: Readonly<Record<LogoFormat, string>> = {
  png: '',
  webp: '.webp',
  avif: '.avif',
};

/**
 * The public path of a rendition, built by code. The Market is in the path because an `<img>`
 * request cannot send `x-market-id`. A new upload has a new id, so the path is also its version.
 */
export function logoImagePath(
  marketId: string,
  imageId: string,
  size: LogoSize,
  format: LogoFormat,
): string {
  return `/storefront/site-logo-images/${marketId}/${imageId}/${size}${EXTENSION[format]}`;
}

/** Deletes objects one by one; a failure leaves an unreachable object, never an error to the caller. */
export async function removeObjects(
  store: { delete(key: string): Promise<void> },
  keys: readonly string[],
): Promise<void> {
  await Promise.all(keys.map((key) => store.delete(key).catch(() => undefined)));
}
