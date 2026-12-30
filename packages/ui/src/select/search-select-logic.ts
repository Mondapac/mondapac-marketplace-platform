// The pure rules of the searchable select (single and multiple): matching, ordering, the active
// row and the selection cap. No React here, so the rules are tested without a browser.

export interface SearchSelectOption {
  readonly value: string;
  readonly label: string;
  /** A second line: a category's full path, an owner, a code. Searched as well. */
  readonly description?: string;
  /** Words the search finds and nobody sees, for example the English name of a country. */
  readonly keywords?: string;
  /** A small picture before the label: its URL, or null for the package tile. Left out: no picture. */
  readonly image?: string | null;
  /** `contain` shows the whole picture (a logo) instead of filling the square. */
  readonly imageFit?: 'cover' | 'contain';
  /** A short warning after the label, for example "No seller yet". */
  readonly note?: string;
  readonly disabled?: boolean;
}

/** Letters that look the same and come from different keyboards: Arabic, Persian and Urdu. */
const SAME_LETTERS: Readonly<Record<string, string>> = {
  ى: 'ي',
  ی: 'ي',
  ک: 'ك',
  ة: 'ه',
  ہ: 'ه',
  '\u06D5': 'ه',
};

/**
 * Accents, Arabic vowel signs, and the Hindi dot that many people leave out. Not every mark: in Hindi
 * most of them are the vowels.
 */
const ACCENTS =
  /[\u0300-\u036F\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED\u093C]/gu;

/**
 * Lower case and without accents, so "café" is found by "cafe"; the same for the joiners, the Arabic
 * stretch, and letters and digits that differ only by keyboard.
 */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(ACCENTS, '')
    .replace(/[\u0640\u200C\u200D]/gu, '')
    .replace(/[ىیکةہ\u06D5]/gu, (letter) => SAME_LETTERS[letter] ?? letter)
    .replace(/[٠-٩۰-۹]/gu, (digit) => String((digit.codePointAt(0) ?? 0) & 0xf))
    .toLowerCase()
    .trim();
}

/** Whether a text holds a typed phrase; a joiner in either counts as a space or as nothing. */
export function holdsPhrase(text: string, phrase: string): boolean {
  const forms = (value: string) =>
    [value, value.replace(/[\u200C\u200D]/gu, ' ')].map(normalizeForSearch);
  const sought = forms(phrase);
  return forms(text).some((held) => sought.some((form) => held.includes(form)));
}

/** The words of a typed search. A joiner parts two words, as the space many people type does. */
export const searchWords = (query: string): readonly string[] =>
  query
    .split(/[\s\u200C\u200D]+/u)
    .map(normalizeForSearch)
    .filter((word) => word !== '');

/** Options whose label, description or keywords hold every word of the query. All for an empty query. */
export function filterOptions(
  options: readonly SearchSelectOption[],
  query: string,
): readonly SearchSelectOption[] {
  const words = searchWords(query);
  if (words.length === 0) return options;
  return options.filter(({ label, description = '', keywords = '' }) => {
    const haystack = normalizeForSearch(`${label} ${description} ${keywords}`);
    return words.every((word) => haystack.includes(word));
  });
}

/** The picked options first (in the order picked), then the rest in their own order. */
export function pickedFirst(
  options: readonly SearchSelectOption[],
  picked: readonly SearchSelectOption[],
): readonly SearchSelectOption[] {
  if (picked.length === 0) return options;
  const pickedValues = new Set(picked.map((option) => option.value));
  const top = picked.map((option) => options.find((o) => o.value === option.value) ?? option);
  return [...top, ...options.filter((option) => !pickedValues.has(option.value))];
}

/**
 * The row after moving `delta` steps from `from` (-1 for none yet), skipping disabled rows and
 * wrapping at the ends. -1 when no row can be active.
 */
export function moveActive(
  options: readonly SearchSelectOption[],
  from: number,
  delta: 1 | -1,
): number {
  const enabled = options.filter((option) => option.disabled !== true).length;
  if (enabled === 0) return -1;
  let index = from;
  for (let step = 0; step < options.length; step += 1) {
    index = (index + delta + options.length) % options.length;
    if (from === -1 && delta === -1 && step === 0) index = options.length - 1;
    if (options[index]?.disabled !== true) return index;
  }
  return -1;
}

/** The first and the last enabled row, for Home and End. */
export function edgeActive(options: readonly SearchSelectOption[], end: 'first' | 'last'): number {
  const indexes = options.flatMap((option, index) => (option.disabled === true ? [] : [index]));
  if (indexes.length === 0) return -1;
  return end === 'first' ? indexes[0]! : indexes[indexes.length - 1]!;
}

/** Whether another option may be picked under the cap (no cap when `max` is undefined). */
export function canPickMore(
  picked: readonly SearchSelectOption[],
  max: number | undefined,
): boolean {
  return max === undefined || picked.length < max;
}

/** The picks after toggling an option: removed when picked, added when under the cap, else same. */
export function togglePick(
  picked: readonly SearchSelectOption[],
  option: SearchSelectOption,
  max: number | undefined,
): readonly SearchSelectOption[] {
  if (picked.some((entry) => entry.value === option.value)) {
    return picked.filter((entry) => entry.value !== option.value);
  }
  return canPickMore(picked, max) ? [...picked, option] : picked;
}

/** Whether the search box shows: from `threshold` options, or always for a list that grows. */
export function showsSearch(input: {
  readonly optionCount: number;
  readonly threshold: number;
  readonly always: boolean;
  readonly server: boolean;
}): boolean {
  return input.always || input.server || input.optionCount >= input.threshold;
}
