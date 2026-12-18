import localFont from 'next/font/local';
import type { FontPicks } from '../preferences/appearance.ts';

// Self-hosted: the woff2 files live in the repo (./font-files, SIL Open Font License, licence text
// next to them), so `next build` never needs the internet and the browser never contacts Google
// for a font (no visitor IP goes there before consent; a blocked Google Fonts cannot change layout).
// The CSS stacks (app/globals.css) use the variables; Figtree and Plus Jakarta Sans stay first, so
// Latin digits and brand text keep the brand look in every language.
const figtree = localFont({
  src: [
    { path: './font-files/figtree-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/figtree-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/figtree-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/figtree-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-figtree',
});

const jakarta = localFont({
  src: [
    {
      path: './font-files/plus-jakarta-sans-latin-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: './font-files/plus-jakarta-sans-latin-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
    {
      path: './font-files/plus-jakarta-sans-latin-800-normal.woff2',
      weight: '800',
      style: 'normal',
    },
  ],
  display: 'swap',
  variable: '--font-jakarta',
});

// Script fonts are not preloaded: only a page in that language uses them.
const vazirmatn = localFont({
  src: [
    { path: './font-files/vazirmatn-arabic-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/vazirmatn-arabic-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/vazirmatn-arabic-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/vazirmatn-arabic-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-vazirmatn',
});

const notoArabic = localFont({
  src: [
    {
      path: './font-files/noto-sans-arabic-arabic-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: './font-files/noto-sans-arabic-arabic-500-normal.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: './font-files/noto-sans-arabic-arabic-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: './font-files/noto-sans-arabic-arabic-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-noto-arabic',
});

// Fonts an admin can choose in Settings > Storefront settings > Appearance > Fonts (the closed list is
// FONT_IDS in src/preferences/appearance.ts and the API's FONT_CHOICES). None is preloaded and a page
// puts only the chosen ones on <html> (below), so a visitor downloads only fonts the page uses. All SIL
// Open Font License, files unmodified, licence text beside them. Weights stop at 700: a heading set in
// 800 shows 700 in these fonts.
const inter = localFont({
  src: [
    { path: './font-files/inter-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/inter-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/inter-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/inter-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-inter',
});

const dmSans = localFont({
  src: [
    { path: './font-files/dm-sans-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/dm-sans-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/dm-sans-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/dm-sans-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-dm-sans',
});

const lora = localFont({
  src: [
    { path: './font-files/lora-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/lora-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/lora-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/lora-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-lora',
});

const sourceSans = localFont({
  src: [
    { path: './font-files/source-sans-3-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/source-sans-3-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/source-sans-3-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/source-sans-3-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-source-sans',
});

const plexArabic = localFont({
  src: [
    {
      path: './font-files/ibm-plex-sans-arabic-arabic-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: './font-files/ibm-plex-sans-arabic-arabic-500-normal.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: './font-files/ibm-plex-sans-arabic-arabic-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: './font-files/ibm-plex-sans-arabic-arabic-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-plex-arabic',
});

const cairo = localFont({
  src: [
    { path: './font-files/cairo-arabic-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './font-files/cairo-arabic-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './font-files/cairo-arabic-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './font-files/cairo-arabic-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-cairo',
});

const naskh = localFont({
  src: [
    {
      path: './font-files/noto-naskh-arabic-arabic-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: './font-files/noto-naskh-arabic-arabic-500-normal.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: './font-files/noto-naskh-arabic-arabic-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: './font-files/noto-naskh-arabic-arabic-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  display: 'swap',
  preload: false,
  variable: '--font-naskh',
});

const VARIABLE: Readonly<Record<string, string>> = {
  figtree: figtree.variable,
  inter: inter.variable,
  'dm-sans': dmSans.variable,
  lora: lora.variable,
  'source-sans-3': sourceSans.variable,
  'noto-sans-arabic': notoArabic.variable,
  'plex-arabic': plexArabic.variable,
  vazirmatn: vazirmatn.variable,
  cairo: cairo.variable,
  'noto-naskh': naskh.variable,
};

const DEFAULT_PICKS: FontPicks = {
  enHeading: 'default',
  enBody: 'default',
  fa: 'default',
  ar: 'default',
};

/**
 * The class names (CSS variables) of the fonts a page in this language needs, for `<html>`: the
 * English heading and body fonts, and the script font of fa or ar pages. `picks` are the admin's
 * choices (globals.css reads the stacks written by `fontTokens`); a font not named here is not on the
 * page, so it is never downloaded.
 */
export function fontClassNames(locale: string, picks: FontPicks = DEFAULT_PICKS): string {
  const language = locale.split('-')[0]!.toLowerCase();
  const names = [
    picks.enBody === 'default' ? figtree.variable : VARIABLE[picks.enBody],
    picks.enHeading === 'default' ? jakarta.variable : VARIABLE[picks.enHeading],
  ];
  if (language === 'fa')
    names.push(picks.fa === 'default' ? vazirmatn.variable : VARIABLE[picks.fa]);
  if (language === 'ar')
    names.push(picks.ar === 'default' ? notoArabic.variable : VARIABLE[picks.ar]);
  return [...new Set(names.filter((n): n is string => n !== undefined))].join(' ');
}
