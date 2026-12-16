import 'server-only';
import type { Metadata, MetadataRoute } from 'next';
import { storefrontApiConfig } from '../storefront/config.ts';
import { ICONS } from '../pwa/pwa-config.ts';
import { siteIconPath, type SiteIconFile, type SiteSeo } from './seo-settings.ts';

// The icons of the site: the Market's uploaded site icon when it has one (SEO settings, Site
// icon), else the leaf mark. An uploaded icon is served by the API under a versioned path, so a
// browser keeps it for a day and a new upload is a new address; it is linked on the image origin
// (the API origin as the browser reaches it, or a CDN in front of it). Without an image origin
// there is nothing to link to, so the leaf mark stays.

/** The fixed path browsers and crawlers ask for without reading the page. */
export const FAVICON_PATH = '/favicon.ico';

/** An icon file of the uploaded icon as an absolute URL on the image origin; undefined without. */
export function uploadedIconUrl(site: SiteSeo, file: SiteIconFile): string | undefined {
  const origin = storefrontApiConfig()?.imageOrigin;
  if (site.siteIcon === null || origin === null || origin === undefined) return undefined;
  return new URL(siteIconPath(site.siteIcon, file), origin).href;
}

/** The `icons` of the page head. The fixed /favicon.ico stays first so every browser finds it. */
export function headIcons(site: SiteSeo): NonNullable<Metadata['icons']> {
  const png48 = uploadedIconUrl(site, 'icon-48.png');
  const png96 = uploadedIconUrl(site, 'icon-96.png');
  const apple = uploadedIconUrl(site, 'apple-180.png');
  return {
    icon: [
      { url: FAVICON_PATH, sizes: '48x48' },
      ...(png48 === undefined ? [] : [{ url: png48, sizes: '48x48', type: 'image/png' }]),
      ...(png96 === undefined ? [] : [{ url: png96, sizes: '96x96', type: 'image/png' }]),
    ],
    apple: [{ url: apple ?? ICONS.apple, sizes: '180x180', type: 'image/png' }],
  };
}

/** The manifest's icons: the uploaded set, or the leaf set. */
export function manifestIcons(site: SiteSeo): NonNullable<MetadataRoute.Manifest['icons']> {
  const small = uploadedIconUrl(site, 'icon-192.png');
  const large = uploadedIconUrl(site, 'icon-512.png');
  const maskable = uploadedIconUrl(site, 'maskable-512.png');
  const apple = uploadedIconUrl(site, 'apple-180.png');
  return [
    { src: small ?? ICONS.small, sizes: '192x192', type: 'image/png' },
    { src: large ?? ICONS.large, sizes: '512x512', type: 'image/png' },
    { src: maskable ?? ICONS.maskable, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: apple ?? ICONS.apple, sizes: '180x180', type: 'image/png' },
  ];
}
