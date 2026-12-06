import { directionOf, languageTag } from './locale.ts';

// Text that always reads left to right on a right-to-left page (language module phase 2): prices,
// order numbers, phone numbers and postcodes. They are wrapped in Unicode isolates (LRI ... PDI),
// so they work inside a translated sentence, an attribute or an aria-label alike, and the words
// around them keep their order. An English page gets the text unchanged.

const LRI = '⁦';
const PDI = '⁩';

/** `text` as one left-to-right island when `locale` reads right to left; unchanged otherwise. */
export function ltr(text: string, locale: string): string {
  if (text === '' || directionOf(languageTag(locale)) !== 'rtl') return text;
  return `${LRI}${text}${PDI}`;
}
