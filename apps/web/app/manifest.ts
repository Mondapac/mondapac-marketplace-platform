import type { MetadataRoute } from 'next';
import { getTranslations } from 'next-intl/server';
import { BACKGROUND_COLOR, THEME_COLOR } from '../src/pwa/pwa-config.ts';
import { loadSiteSeo } from '../src/seo/seo-settings.ts';
import { manifestIcons } from '../src/seo/site-icons.ts';

/**
 * The web app manifest (PWA level: installable shell plus an offline page, no offline data).
 * The name is the store title from messages, never a literal. start_url carries no source
 * parameter: analytics need consent (src/consent) and an install launch has no consent decision
 * to read, so the plain "/" is used.
 */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const [t, site] = await Promise.all([getTranslations('store'), loadSiteSeo()]);
  const name = site.siteName ?? t('title');
  return {
    name,
    short_name: name,
    description: site.defaultDescription ?? t('description'),
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: THEME_COLOR,
    background_color: BACKGROUND_COLOR,
    icons: manifestIcons(site),
  };
}
