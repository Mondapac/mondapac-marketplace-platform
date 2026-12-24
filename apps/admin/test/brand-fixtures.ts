import type { BrandDetail, BrandLanguage, BrandRow } from '../src/brands/types.ts';

/** The text, search and picture parts of a brand that has none of them set. */
export const BRAND_TEXT_PARTS: Pick<
  BrandRow,
  'summaryLocale' | 'summaryChangedAt' | 'sourceFingerprint' | 'seo' | 'headerFocus'
> = {
  summaryLocale: 'en',
  summaryChangedAt: '2026-10-11T01:00:00.000Z',
  sourceFingerprint: 'a'.repeat(64),
  seo: { title: null, description: null, noindex: false },
  headerFocus: { x: 50, y: 50 },
};

/** The spelling counts and names of a brand that has none (brand.get). */
export const NO_SPELLING_COUNTS: Pick<
  BrandDetail,
  'archivedAliases' | 'aliasProducts' | 'unlinkedNames' | 'unbrandedProductCount'
> = { archivedAliases: [], aliasProducts: [], unlinkedNames: [], unbrandedProductCount: null };

export const language = (
  code: string,
  nativeName: string,
  englishName: string,
  over: Partial<BrandLanguage> = {},
): BrandLanguage => ({
  code,
  nativeName,
  englishName,
  direction: 'ltr',
  state: 'published',
  isDefault: false,
  writable: true,
  ...over,
});

/** English (the source), Persian and Arabic, Turkish still a draft, French turned off. */
export const BRAND_LANGUAGES: readonly BrandLanguage[] = [
  language('en', 'English', 'English', { isDefault: true }),
  language('fa', 'فارسی', 'Persian', { direction: 'rtl' }),
  language('ar', 'العربية', 'Arabic', { direction: 'rtl' }),
  language('tr', 'Türkçe', 'Turkish', { state: 'draft' }),
  language('fr', 'Français', 'French', { state: 'turned-off', writable: false }),
];
