// The Market's blocked words (unified blocked words, phase 2; design section 2-1): one live list,
// every word in one category, and each category says what its words do in each area. The areas
// and actions are the platform's (platform/content-filter/live-blocked-words.ts), restated here so
// the domain imports nothing.

export type BlockedWordArea = 'catalogue' | 'reviews' | 'assistant';
export type BlockedWordAction = 'refuse' | 'hold' | 'off';

/** A starter category: made for every Market by the seed (and by the migration for a Market that had words). */
export interface StarterBlockedWordCategory {
  readonly code: string;
  /** The name per language (the design's three languages; an admin may add more in phase 3). */
  readonly names: Readonly<Record<string, string>>;
  readonly actions: Readonly<Record<BlockedWordArea, BlockedWordAction>>;
}

/**
 * The starter categories, as the design's table (section 2-1). The migration
 * 20261207030000_settings_blocked_words_unified holds the same values.
 */
export const STARTER_BLOCKED_WORD_CATEGORIES: readonly StarterBlockedWordCategory[] = [
  {
    code: 'profanity',
    names: { en: 'Profanity', fa: 'توهین و فحش', ar: 'ألفاظ نابية' },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
  },
  {
    code: 'sexual',
    names: { en: 'Sexual', fa: 'جنسی', ar: 'محتوى جنسي' },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
  },
  {
    code: 'hate',
    names: { en: 'Hate and discrimination', fa: 'نفرت‌پراکنی و تبعیض', ar: 'كراهية وتمييز' },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
  },
  {
    code: 'political',
    names: { en: 'Political', fa: 'سیاسی', ar: 'سياسي' },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'hold' },
  },
  {
    code: 'cultural-religious',
    names: { en: 'Cultural and religious', fa: 'فرهنگی و مذهبی', ar: 'ثقافي وديني' },
    actions: { catalogue: 'hold', reviews: 'hold', assistant: 'off' },
  },
  {
    code: 'other',
    names: { en: 'Other', fa: 'سایر', ar: 'أخرى' },
    actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' },
  },
];

/**
 * The starter category of a word with no other: an admin's word from the Reviews page, and a
 * starter word the Market file does not place (`contentFilter.termCategories`).
 */
export const DEFAULT_BLOCKED_WORD_CATEGORY = 'profanity';

/** Where a word came from: the Market file's starter list, or an admin. */
export type BlockedWordSource = 'base' | 'admin';
