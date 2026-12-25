// The direction of a panel language and the isolates that keep Latin text whole in it. The list
// below names scripts, not languages: a language added to the registry needs no change here.
const RTL_SCRIPTS = new Set([
  'Adlm',
  'Arab',
  'Hebr',
  'Mand',
  'Nkoo',
  'Rohg',
  'Samr',
  'Syrc',
  'Thaa',
]);

export type TextDirection = 'ltr' | 'rtl';

const directions = new Map<string, TextDirection>();

/** The direction a BCP 47 locale is written in ("fa" and "ar-AU" read right to left). */
export function directionOf(locale: string): TextDirection {
  let direction = directions.get(locale);
  if (direction === undefined) {
    const script = new Intl.Locale(locale).maximize().script ?? '';
    direction = RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
    directions.set(locale, direction);
  }
  return direction;
}

const LRI = '\u2066';
const RLI = '\u2067';
const FSI = '\u2068';
const PDI = '\u2069';

/**
 * `text` as one left-to-right island when `locale` reads right to left; unchanged otherwise. For
 * amounts, order numbers, SKUs and phone numbers inside a sentence, an attribute or an aria-label.
 * Never for the value of a field or a file: the marks would be part of it.
 */
export function ltr(text: string, locale: string): string {
  return text === '' || directionOf(locale) === 'ltr' ? text : `${LRI}${text}${PDI}`;
}

/** Words of the page's own language with a number in them ("3 hours"), as one island. */
export function phrase(text: string, locale: string): string {
  return text === '' || directionOf(locale) === 'ltr' ? text : `${RLI}${text}${PDI}`;
}

/**
 * Text people typed (a shop's or a person's name) as one island that takes the direction of its own
 * first letter, on a right-to-left page; unchanged otherwise. In markup, `<bdi>` does the same.
 */
export function isolate(text: string, locale: string): string {
  return text === '' || directionOf(locale) === 'ltr' ? text : `${FSI}${text}${PDI}`;
}
