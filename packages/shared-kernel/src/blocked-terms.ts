/**
 * The one matcher for blocked words (unified blocked words list, phase 1, owner decision 6 Dec
 * 2026): the platform content filter and the review text checks both use it, so a word is found
 * the same way everywhere. Pure, with no import (shared kernel, ADR-0008).
 *
 * Matching is on whole words or whole phrases of a folded form of both the text and the terms:
 * compatibility forms folded (NFKC), lower case, Arabic letter forms turned into the Persian ones,
 * marks, tatweel and invisible characters dropped, Persian and Arabic digits made ASCII, and
 * Cyrillic and Greek letters that look like Latin ones made Latin. A word of a term with four
 * letters or more also matches simple disguises inside the word: `@` for a, `0` for o, `1` for i,
 * `$` for s, `*` in place of an inner letter (`f*ck`) and a dot, dash or underscore between letters
 * (`f.u.c.k`). Shorter words match only as written, to keep wrong hits rare.
 *
 * Every term of every language is tried on every text: a text may mix languages. The text and the
 * terms never leave this file; a caller gets a yes or no, or the positions of the terms that hit.
 */

// Characters that draw nothing: default-ignorables (zero-width non-joiner and joiner, soft hyphen,
// direction marks, variation selectors), the Arabic tatweel and the marks of the Arabic script
// (harakat, the dagger alif and the Quranic marks).
const DRAWS_NOTHING = /\p{DI}|\u0640|(?=\p{Script_Extensions=Arabic})\p{Mn}/gu;

// Arabic letter forms written for the Persian ones.
const ARABIC_FORMS: Readonly<Record<string, string>> = {
  ي: 'ی', // ي yeh
  ى: 'ی', // ى alef maksura
  ك: 'ک', // ك kaf
  ة: 'ه', // ة teh marbuta
};
const ARABIC_FORM = new RegExp(`[${Object.keys(ARABIC_FORMS).join('')}]`, 'gu');

// Arabic-Indic (U+0660-0669) and Extended Arabic-Indic (U+06F0-06F9) digits; NFKC keeps them.
const EASTERN_DIGIT = /[٠-٩۰-۹]/gu;

// Cyrillic and Greek letters that read as Latin ones (UTS #39 style, the short list the review
// contact checks used), plus the Latin script small g.
const LOOK_ALIKES: Readonly<Record<string, string>> = {
  а: 'a',
  в: 'b',
  с: 'c',
  е: 'e',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  т: 't',
  х: 'x',
  у: 'y',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  ɡ: 'g',
  α: 'a',
  β: 'b',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
  ϲ: 'c',
};
const LOOK_ALIKE = new RegExp(`[${Object.keys(LOOK_ALIKES).join('')}]`, 'gu');

const SPACES = /\s+/gu;

/**
 * The folded form blocked words are matched on (see the file comment). Used for matching only:
 * a stored text is never changed.
 */
export function foldForBlockedTerms(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(DRAWS_NOTHING, '')
    .replace(ARABIC_FORM, (letter) => ARABIC_FORMS[letter]!)
    .replace(EASTERN_DIGIT, (digit) => {
      const code = digit.codePointAt(0)!;
      return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
    })
    .replace(LOOK_ALIKE, (letter) => LOOK_ALIKES[letter]!)
    .replace(SPACES, ' ');
}

/** A word of a term this long or longer also matches the disguises; a shorter one does not. */
export const BLOCKED_TERM_DISGUISE_MIN_LETTERS = 4;

// The stand-ins for a letter, inside a word of at least four letters.
const STAND_INS: Readonly<Record<string, string>> = { a: '@', o: '0', i: '1', s: '\\$' };
// Between two letters of such a word: at most one dot, dash or underscore. Never `*`, which only
// stands for a letter, so each character of the text has one reading and a match stays linear.
const BETWEEN_LETTERS = '[._-]?';
const INNER_LETTER = '\\*';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function wordSource(word: string): string {
  const letters = Array.from(word);
  const disguisable =
    letters.length >= BLOCKED_TERM_DISGUISE_MIN_LETTERS &&
    letters.every((letter) => /\p{L}/u.test(letter));
  if (!disguisable) return escapeRegExp(word);
  return letters
    .map((letter, index) => {
      const ways = [escapeRegExp(letter)];
      const standIn = STAND_INS[letter];
      if (standIn !== undefined) ways.push(standIn);
      if (index > 0 && index < letters.length - 1) ways.push(INNER_LETTER);
      return ways.length === 1 ? ways[0] : `(?:${ways.join('|')})`;
    })
    .join(BETWEEN_LETTERS);
}

/** The pattern of one term, without the word edges; null when the term folds to nothing. */
function termSource(term: string): string | null {
  const folded = foldForBlockedTerms(term).trim();
  if (folded === '') return null;
  return folded.split(' ').map(wordSource).join(' ');
}

// A hit must start and end at a word edge: no letter or digit just outside. Markup or a stray
// character around a word (`*word*`, `**word**`, `@word`) is an edge, not part of the word.
const BEFORE = '(?<![\\p{L}\\p{N}])';
const AFTER = '(?![\\p{L}\\p{N}])';
const edged = (source: string): string => `${BEFORE}(?:${source})${AFTER}`;

/** One compiled list. Build it once per list and keep it; testing a text is cheap. */
export interface BlockedTermMatcher {
  /** True when the text holds any term of the list. */
  holds(text: string): boolean;
  /** The positions, in the given list, of every term the text holds (ascending). */
  hits(text: string): readonly number[];
}

/** Compiles a list of blocked terms (any languages, any order; blanks are ignored). */
export function compileBlockedTerms(terms: readonly string[]): BlockedTermMatcher {
  const sources = terms.map(termSource);
  const live = [...new Set(sources.filter((source): source is string => source !== null))];
  const any = live.length === 0 ? null : new RegExp(edged(live.join('|')), 'u');
  let each: readonly (RegExp | null)[] | undefined;
  const holdsFolded = (folded: string): boolean => any !== null && any.test(folded);
  return {
    holds: (text) => text !== '' && holdsFolded(foldForBlockedTerms(text)),
    hits: (text) => {
      if (text === '') return [];
      const folded = foldForBlockedTerms(text);
      if (!holdsFolded(folded)) return [];
      each ??= sources.map((source) => (source === null ? null : new RegExp(edged(source), 'u')));
      const found: number[] = [];
      each.forEach((pattern, index) => {
        if (pattern?.test(folded)) found.push(index);
      });
      return found;
    },
  };
}

// Compiled lists kept for holdsBlockedTerm: by array (a Market config list or a live list snapshot
// is the same array on every call) and, for a new array with the same words, by a hash of the words
// (Mohammad, PR 1733: never a JSON copy of the whole list as the key). A hash hit is confirmed word
// by word, so two lists that share a hash never share a matcher. A few lists at most.
const BY_LIST = new WeakMap<readonly string[], BlockedTermMatcher>();
const BY_HASH = new Map<
  number,
  { readonly terms: readonly string[]; readonly matcher: BlockedTermMatcher }[]
>();
const MAX_LISTS_BY_HASH = 16;
let listsByHash = 0;

/** FNV-1a (32 bits) over the words, each closed by a separator no term holds. */
function hashOfTerms(terms: readonly string[]): number {
  let hash = 0x811c9dc5;
  for (const term of terms) {
    for (let index = 0; index < term.length; index += 1) {
      hash = Math.imul(hash ^ term.charCodeAt(index), 0x01000193);
    }
    hash = Math.imul(hash ^ 0xffff, 0x01000193);
  }
  return hash >>> 0;
}

const sameTerms = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((term, index) => term === b[index]);

function matcherOf(terms: readonly string[]): BlockedTermMatcher {
  const known = BY_LIST.get(terms);
  if (known !== undefined) return known;
  const hash = hashOfTerms(terms);
  const bucket = BY_HASH.get(hash) ?? [];
  let matcher = bucket.find((entry) => sameTerms(entry.terms, terms))?.matcher;
  if (matcher === undefined) {
    matcher = compileBlockedTerms(terms);
    if (listsByHash >= MAX_LISTS_BY_HASH) {
      // The oldest hash first (a Map keeps insertion order).
      const [oldest, entries] = BY_HASH.entries().next().value!;
      BY_HASH.delete(oldest);
      listsByHash -= entries.length;
    }
    BY_HASH.set(hash, [...(BY_HASH.get(hash) ?? []), { terms: [...terms], matcher }]);
    listsByHash += 1;
  }
  BY_LIST.set(terms, matcher);
  return matcher;
}

/** True when the text holds a term of the list as a whole word or whole phrase. */
export function holdsBlockedTerm(text: string, terms: readonly string[]): boolean {
  if (text === '' || terms.length === 0) return false;
  return matcherOf(terms).holds(text);
}
