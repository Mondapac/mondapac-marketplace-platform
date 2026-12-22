import { parsePlainText } from '@mondapac/shared-kernel';

// The text limits of a category, shared by the tree editor and the seed.

export const CATEGORY_NAME_MAX = 120;
export const CATEGORY_SHORT_DESCRIPTION_MAX = 300;
export const CATEGORY_KEYWORDS_MAX = 20;
export const CATEGORY_KEYWORD_MAX = 40;

const CONTROL = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const lengthOf = (value: string): number => [...value].length;

/** One line of plain text of 1 to `max` characters, with no outer space and no hidden character. */
export function isCategoryPlainText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    lengthOf(value) >= 1 &&
    lengthOf(value) <= max &&
    !CONTROL.test(value) &&
    parsePlainText(value).ok
  );
}
