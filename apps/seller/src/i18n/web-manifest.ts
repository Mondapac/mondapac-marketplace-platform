import type { MetadataRoute } from 'next';

const MANIFEST_PATH = '/manifest.webmanifest';
/** The query that names the language of the installed app's name. */
export const MANIFEST_LANGUAGE = 'lang';

/** Where a page in this language finds the manifest. English has no query: its address never changed. */
export const manifestPath = (language: string): string =>
  language === 'en'
    ? MANIFEST_PATH
    : `${MANIFEST_PATH}?${new URLSearchParams({ [MANIFEST_LANGUAGE]: language }).toString()}`;

/** Lets the panel be added to a phone's Home Screen: on an iPhone the only way to notifications. */
export const webManifest = (words: {
  readonly locale: string;
  readonly dir: 'ltr' | 'rtl';
  readonly title: string;
  readonly short: string;
}): MetadataRoute.Manifest => ({
  // The same app in every language: the id never names one.
  id: '/',
  lang: words.locale,
  dir: words.dir,
  name: words.title,
  short_name: words.short,
  start_url: '/',
  scope: '/',
  display: 'standalone',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    {
      src: '/icons/icon-512-maskable.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
});
