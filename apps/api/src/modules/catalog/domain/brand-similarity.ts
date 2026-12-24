import type { Id } from '@mondapac/shared-kernel';

// Which active brands a brand name resembles (brands upgrade PR 4.1), for the admin who decides on a
// seller's proposal. Only a hint: nothing here merges, refuses or links anything. The Duplicates page
// asks for one shared key (`brandNameKey`); this also finds "Fuji Foods" for "Fuji Food".

/**
 * Why a brand is similar, the nearest first:
 * - `same-name`: the same letters and digits, apart from case, accents, spaces and punctuation;
 * - `close-spelling`: one or two letters added, left out, changed or swapped;
 * - `one-word`: the same words with one more or one less;
 * - `same-start`: the same first word, or one name begins with the other (four letters or more).
 */
export const BRAND_SIMILARITIES = [
  'same-name',
  'close-spelling',
  'one-word',
  'same-start',
] as const;
export type BrandSimilarity = (typeof BRAND_SIMILARITIES)[number];

/** An active brand with the spellings that resolve to it. */
export interface BrandSpellings {
  readonly id: Id<'Brand'>;
  readonly name: string;
  readonly aliases: readonly string[];
}

export interface SimilarBrand {
  readonly id: Id<'Brand'>;
  readonly name: string;
  readonly similarity: BrandSimilarity;
  /** For `close-spelling`: how many letters apart (1 or 2); null otherwise. */
  readonly lettersApart: number | null;
  /** The other spelling that is similar, when it is nearer than the name; null for the name. */
  readonly matchedAlias: string | null;
}

/** The shortest name, in letters, whose start says anything. */
const START_MIN = 4;
/** Names shorter than this are never compared letter by letter: "ABC" is not a typo of "ABD". */
const ONE_LETTER_MIN = 4;
/** From this length two letters may differ. */
const TWO_LETTERS_MIN = 8;

/** Latin accents, Arabic vowel marks and the Arabic stretch: the same name with or without them. */
const FOLDED_MARKS = /[\u0300-\u036f]|\u0640|[\u064b-\u065f]|\u0670/gu;
/** Joiners and apostrophes inside a word: "Ali's" is one word. */
const IN_WORD = /['\u200c\u2019]|\u200d/gu;
/** Marks of other scripts are letters' vowels, so they stay in the word. */
const BETWEEN_WORDS = /[^\p{L}\p{N}\p{M}]+/u;

interface Folded {
  readonly words: readonly string[];
  /** The words joined with a space. */
  readonly phrase: string;
  /** The letters of the words, without spaces, as code points. */
  readonly letters: readonly string[];
  readonly key: string;
  /** The first letters, {@link START_MIN} of them; null for a shorter name. */
  readonly start: string | null;
  /** One bit per letter (its code point modulo 32): a cheap bound on the letters apart. */
  readonly mask: number;
}

/** The Arabic yeh and kaf are read as the Persian ones: keyboards write either. */
function fold(name: string): Folded | null {
  const words = name
    .normalize('NFKD')
    .replace(FOLDED_MARKS, '')
    .normalize('NFC')
    .replace(IN_WORD, '')
    .toLowerCase()
    .replace(/[\u0649\u064a]/gu, '\u06cc')
    .replace(/\u0643/gu, '\u06a9')
    .replace(/&/gu, ' and ')
    .split(BETWEEN_WORDS)
    .filter((word) => word !== '');
  if (words.length === 0) return null;
  const key = words.join('');
  const letters = [...key];
  let mask = 0;
  for (const letter of letters) mask |= 1 << (letter.codePointAt(0)! & 31);
  return {
    words,
    phrase: words.join(' '),
    letters,
    key,
    start: letters.length < START_MIN ? null : letters.slice(0, START_MIN).join(''),
    mask,
  };
}

/** Every phrase with one word left out. */
const withoutOneWord = (words: readonly string[]): string[] =>
  words.length < 2
    ? []
    : words.map((_, out) => words.filter((_word, index) => index !== out).join(' '));

/** How many letters may differ for a name of this length. */
const lettersAllowed = (length: number): number =>
  length < ONE_LETTER_MIN ? 0 : length < TWO_LETTERS_MIN ? 1 : 2;

function bitsOf(value: number): number {
  let left = value;
  let count = 0;
  while (left !== 0) {
    left &= left - 1;
    count += 1;
  }
  return count;
}

/**
 * The letters added, left out, changed or swapped with their neighbour between two names (the
 * optimal string alignment distance), or null when they are more than `most`.
 */
export function lettersApart(
  a: readonly string[],
  b: readonly string[],
  most: number,
): number | null {
  // The shared start and end cost nothing; most pairs are settled by what is left.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const height = endA - start;
  const width = endB - start;
  if (Math.abs(height - width) > most) return null;
  // Only the cells within `most` of the diagonal can hold an answer; the rest stay past it.
  const past = most + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: width + 1 }, (_, index) => Math.min(index, past));
  let leastBefore = 0;
  for (let i = 1; i <= height; i += 1) {
    const row = new Array<number>(width + 1).fill(past);
    if (i <= most) row[0] = i;
    let least = row[0]!;
    const letter = a[start + i - 1];
    for (let j = Math.max(1, i - most); j <= Math.min(width, i + most); j += 1) {
      const other = b[start + j - 1];
      let best = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (letter === other ? 0 : 1));
      if (i > 1 && j > 1 && letter === b[start + j - 2] && a[start + i - 2] === other) {
        best = Math.min(best, beforeLast[j - 2]! + 1);
      }
      row[j] = best;
      if (best < least) least = best;
    }
    // A swap reaches back two rows, so both must be past the limit.
    if (least > most && leastBefore > most) return null;
    leastBefore = least;
    beforeLast = last;
    last = row;
  }
  const apart = last[width]!;
  return apart > most ? null : apart;
}

interface Spelling {
  readonly brand: number;
  readonly alias: string | null;
  readonly folded: Folded;
}

interface Match {
  readonly rank: number;
  /** Letters apart for a close spelling, else how much longer or shorter the spelling is. */
  readonly apart: number;
  readonly alias: string | null;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const found = map.get(key);
  if (found === undefined) map.set(key, [value]);
  else found.push(value);
};

const NONE: readonly Spelling[] = [];

/**
 * The active brands, indexed once, so a whole page of names is compared without reading or folding
 * the brands again for each.
 */
export class BrandSimilarityIndex {
  readonly #brands: readonly BrandSpellings[];
  readonly #byKey = new Map<string, Spelling[]>();
  readonly #byPhrase = new Map<string, Spelling[]>();
  readonly #byShorterPhrase = new Map<string, Spelling[]>();
  readonly #byStart = new Map<string, Spelling[]>();
  readonly #byLength = new Map<number, Spelling[]>();

  constructor(brands: readonly BrandSpellings[]) {
    this.#brands = brands;
    for (const [brand, { name, aliases }] of brands.entries()) {
      for (const alias of [null, ...aliases]) {
        const folded = fold(alias ?? name);
        if (folded === null) continue;
        const spelling: Spelling = { brand, alias, folded };
        push(this.#byKey, folded.key, spelling);
        push(this.#byPhrase, folded.phrase, spelling);
        for (const phrase of withoutOneWord(folded.words)) {
          push(this.#byShorterPhrase, phrase, spelling);
        }
        if (folded.start !== null) push(this.#byStart, folded.start, spelling);
        push(this.#byLength, folded.letters.length, spelling);
      }
    }
  }

  /**
   * The brands similar to `name`, the nearest first: by {@link BRAND_SIMILARITIES}, then by the
   * letters apart (or the difference in length), then by name. `except` (the brand itself) is left out. A brand is listed once,
   * for its nearest spelling; its name wins a tie with an alias.
   */
  similarTo(name: string, except: Id<'Brand'>): readonly SimilarBrand[] {
    const typed = fold(name);
    if (typed === null) return [];
    const best = new Map<number, Match>();
    const offer = ({ brand, alias }: Spelling, similarity: BrandSimilarity, apart: number) => {
      const rank = BRAND_SIMILARITIES.indexOf(similarity);
      const known = best.get(brand);
      if (known !== undefined) {
        const nearer = rank - known.rank || apart - known.apart;
        if (nearer > 0 || (nearer === 0 && (alias !== null || known.alias === null))) return;
      }
      best.set(brand, { rank, apart, alias });
    };

    for (const found of this.#byKey.get(typed.key) ?? NONE) offer(found, 'same-name', 0);

    const { length } = typed.letters;
    const longer = (found: Spelling): number => Math.abs(found.folded.letters.length - length);
    // A whole word more or less is said as such, also when the word is as short as two letters.
    const oneWord = new Set(this.#byShorterPhrase.get(typed.phrase) ?? NONE);
    for (const phrase of withoutOneWord(typed.words)) {
      for (const found of this.#byPhrase.get(phrase) ?? NONE) oneWord.add(found);
    }
    for (const found of oneWord) offer(found, 'one-word', longer(found));

    const most = lettersAllowed(length);
    for (let other = length - most; most > 0 && other <= length + most; other += 1) {
      const allowed = lettersAllowed(Math.min(length, other));
      if (Math.abs(length - other) > allowed) continue;
      for (const found of this.#byLength.get(other) ?? NONE) {
        // One letter added, left out or changed moves at most two bits of the mask.
        if (bitsOf(typed.mask ^ found.folded.mask) > 2 * allowed || oneWord.has(found)) continue;
        const apart = lettersApart(typed.letters, found.folded.letters, allowed);
        if (apart !== null && apart > 0) offer(found, 'close-spelling', apart);
      }
    }

    if (typed.start !== null) {
      for (const found of this.#byStart.get(typed.start) ?? NONE) {
        const { folded } = found;
        const sameStart =
          folded.key.startsWith(typed.key) ||
          typed.key.startsWith(folded.key) ||
          (folded.words[0] === typed.words[0] && [...folded.words[0]!].length >= START_MIN);
        if (sameStart) offer(found, 'same-start', longer(found));
      }
    }

    return [...best]
      .map(([index, match]) => ({ brand: this.#brands[index]!, match }))
      .filter(({ brand }) => brand.id !== except)
      .sort(
        (a, b) =>
          a.match.rank - b.match.rank ||
          a.match.apart - b.match.apart ||
          (a.brand.name < b.brand.name ? -1 : a.brand.name > b.brand.name ? 1 : 0) ||
          (a.brand.id < b.brand.id ? -1 : 1),
      )
      .map(({ brand, match }) => {
        const similarity = BRAND_SIMILARITIES[match.rank]!;
        return {
          id: brand.id,
          name: brand.name,
          similarity,
          lettersApart: similarity === 'close-spelling' ? match.apart : null,
          matchedAlias: match.alias,
        };
      });
  }
}
