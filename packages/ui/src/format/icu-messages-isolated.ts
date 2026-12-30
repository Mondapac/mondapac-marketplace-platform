import { directionOf, isolate, ltr, phrase } from './direction.ts';
import formatMessage from './icu-messages.ts';

// `icu-messages.ts` for a panel that is read from right to left: a text value put into a sentence
// ("Sold by {name}") becomes an island of its own direction, so that a Latin name, an email address
// or an order number does not swap places with the words and signs around it. Texts of a
// left-to-right language do not change. An arrow from one value to the next ("{from} → {to}") turns
// round, and a sentence that is all Latin (a name, or a text with no translation yet) stays whole,
// with values, without them ("7 days") and with markup in it. `withPanelMessages(config, { isolateValues: true })`.

/**
 * `{state, select, …}` compares the value itself, and `{days, plural, …}` counts it, also when it
 * came as text ("30").
 */
const USED_AS_IS = /\{\s*([\w-]+)\s*,\s*(?:select|plural|selectordinal|number)\s*[,}]/g;
/** A sign written before a number ("+{count} more") or after it ("{age}+") stays with it. */
const SIGNED =
  /[+\u2212]\{\s*[\w-]+\s*(?:,\s*number\s*)?\}%?|\{\s*[\w-]+\s*(?:,\s*number\s*)?\}\+/gu;
const LATIN = /[A-Za-z0-9]/;
const LATIN_LETTER = /\p{Script=Latin}/u;
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
/** Around a left-to-right text with markup in it. */
const OPEN = '\u2066';
const CLOSE = '\u2069';
/** The values that were made islands, which say nothing about the sentence. */
const ISLANDS = /\u2068[^\u2069]*\u2069/gu;

/** The first and the last sign of a text; between two letters nothing can change its place. */
const LETTERS_AT_BOTH_ENDS = /^\p{L}(?:.*\p{L})?$/su;

/** The words of a text with markup in it, whose tags are elements or lists of them. */
const wordsOf = (parts: unknown): string => {
  if (typeof parts === 'string') return parts;
  if (Array.isArray(parts)) return parts.map(wordsOf).join('');
  const props = (parts as { props?: { children?: unknown } } | null | undefined)?.props;
  return props === undefined ? '' : wordsOf(props.children);
};

/** Words of a left-to-right language and none of the page's own: a text with no translation yet. */
const isLatin = (words: string): boolean => LATIN_LETTER.test(words) && !RTL_LETTER.test(words);

/** A word of a sentence, not a unit or a short name ("kg", "GST"), which translations keep. */
const ENGLISH_WORD = /[a-z]{3}/u;
/**
 * An English fallback around a value in the page's own script ("{name} was saved." with "علی"): the
 * value's first letter would turn the sentence round, so it is said from left to right by name.
 */
const isEnglishAround = (message: string, words: string): boolean =>
  !RTL_LETTER.test(message) && RTL_LETTER.test(words) && ENGLISH_WORD.test(words);

const isolated: typeof formatMessage = (key, message, values, options) => {
  if (typeof message !== 'string' || directionOf(options.locale) === 'ltr') {
    return formatMessage(key, message, values, options);
  }
  const text = message.replaceAll('→', '←').replace(SIGNED, '\u2066$&\u2069');
  if (values === undefined) {
    const plain = formatMessage(key, text, values, options);
    return typeof plain === 'string' && isLatin(plain) && !LETTERS_AT_BOTH_ENDS.test(plain)
      ? isolate(plain, options.locale)
      : plain;
  }
  const compared = new Set([...text.matchAll(USED_AS_IS)].map((match) => match[1]));
  const own = Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      typeof value === 'string' && LATIN.test(value) && !compared.has(name)
        ? isolate(value, options.locale)
        : value,
    ]),
  ) as typeof values;
  const said = formatMessage(key, text, own, options);
  if (typeof said !== 'string') {
    // With markup ("<b>3 orders</b> wait."): the marks stand around the parts.
    const inside = wordsOf(said).replace(ISLANDS, '');
    if (!isLatin(inside) && !isEnglishAround(message, inside)) return said;
    return [OPEN, ...(Array.isArray(said) ? (said as (typeof said)[]) : [said]), CLOSE];
  }
  const words = said.replace(ISLANDS, '');
  // Nothing but values and signs ("{from} – {to}"): inside another sentence it would have no
  // direction of its own, and the second value would come first.
  if (
    words !== said &&
    !LATIN_LETTER.test(words) &&
    !RTL_LETTER.test(words) &&
    words.trim() !== ''
  ) {
    return phrase(said, options.locale);
  }
  if (isEnglishAround(message, words)) return ltr(said, options.locale);
  return isLatin(words) ? isolate(said, options.locale) : said;
};

// As in icu-messages.ts: the text arrives as written.
isolated.raw = true;

export default isolated;
