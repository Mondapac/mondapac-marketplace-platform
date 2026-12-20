// The buyer food warning texts an admin may set per Market (Settings › Food & diet › Food data,
// owner decision of 20 Dec 2026, DA4): English only, used in place of the site's own text for the
// Market's default language. Other languages come from the Translations page as usual.

/** Each text the admin may replace, with the placeholder it must keep once (the API checks it). */
export const FOOD_TEXT_PLACEHOLDERS = {
  match: '{names}',
  'clash-allergy-contains': '{names}',
  'clash-allergy-may-contain': '{names}',
  'clash-preference-contains': '{names}',
  'not-recorded': null,
  checking: null,
  unconfirmed: null,
  unknown: null,
  'cart-count': '{count}',
  'cart-footer': null,
  'cart-unknown': null,
  'cart-line-unknown': null,
} as const satisfies Readonly<Record<string, '{names}' | '{count}' | null>>;

export type FoodTextKey = keyof typeof FOOD_TEXT_PLACEHOLDERS;
export type FoodTexts = Readonly<Partial<Record<FoodTextKey, string>>>;

const MAX = 200;
const isKey = (key: string): key is FoodTextKey => Object.hasOwn(FOOD_TEXT_PLACEHOLDERS, key);

/**
 * The texts of an answer (`texts` of `GET settings/public/food-display`): known keys whose value is
 * plain text of at most 200 characters keeping its placeholder once and no other brace. Anything
 * else is left out, so the site's own text shows (a doubtful text never reaches a buyer).
 */
export function foodTextsOf(value: unknown): FoodTexts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const texts: Partial<Record<FoodTextKey, string>> = {};
  for (const [key, text] of Object.entries(value)) {
    if (!isKey(key) || typeof text !== 'string') continue;
    if (text.trim() === '' || Array.from(text).length > MAX || /[<>]/u.test(text)) continue;
    const placeholder = FOOD_TEXT_PLACEHOLDERS[key];
    const parts = placeholder === null ? [text] : text.split(placeholder);
    if (placeholder !== null && parts.length !== 2) continue;
    if (parts.some((part) => /[{}]/u.test(part))) continue;
    texts[key] = text;
  }
  return texts;
}

/**
 * The admin's text for a key with its placeholder filled, or the site's own text when none is set.
 * The value goes in as plain text (React escapes it); nothing else in the text is read.
 */
export function sayFood(
  texts: FoodTexts | undefined,
  key: FoodTextKey,
  site: () => string,
  value?: string,
): string {
  const text = texts?.[key];
  if (text === undefined) return site();
  const placeholder = FOOD_TEXT_PLACEHOLDERS[key];
  return placeholder === null ? text : text.split(placeholder).join(value ?? '');
}
