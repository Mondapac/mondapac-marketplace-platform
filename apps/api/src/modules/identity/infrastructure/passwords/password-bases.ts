/**
 * The "base" of a password: what is left of it once the predictable decoration that people add
 * to a common word to meet a length rule is taken away (identity design 6.5, the pattern rule).
 * `Password123456!`, `P@ssw0rd-2024!!` and `123456Password!!` all have the base `password`.
 *
 * The steps, on the compared form (NFKC, lower-cased):
 * 1. Trim every character that is not a letter from both ends (digits, symbols, spaces).
 * 2. Read the common character substitutions as the letters they stand for (`0` as `o`,
 *    `@` as `a`, `$` as `s`, ...). `1` reads as both `i` and `l`, so there are two variants.
 * 3. Drop every character that is still not a letter (separators, other digits).
 * A third variant skips step 2: every non-letter is dropped, so digits between letters are not
 * read as letters (`Password123456!x` has the bases `passwordieasix` and `passwordx`).
 *
 * KEEP IN STEP WITH scripts/generate-common-passwords.mjs, which derives the checked-in
 * bases with the same steps; the spec checks that every checked-in base is its own base.
 */

const LEET: Readonly<Record<string, string>> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
  '|': 'l',
};

const NOT_LETTER_AT_ENDS = /^\P{L}+|\P{L}+$/gu;
const NOT_LETTER = /\P{L}/gu;

/** A base shorter than this is not compared: too little of the password is a word. */
export const MIN_BASE_LENGTH = 3;

/** The one or two bases of a compared password (empty when nothing word-like is left). */
export function passwordBases(comparable: string): string[] {
  const core = comparable.replace(NOT_LETTER_AT_ENDS, '');
  if (core.length === 0) return [];
  const variants = new Set<string>();
  for (const one of ['i', 'l']) {
    const base = [...core]
      .map((char) => (char === '1' ? one : (LEET[char] ?? char)))
      .join('')
      .replace(NOT_LETTER, '');
    if ([...base].length >= MIN_BASE_LENGTH) variants.add(base);
  }
  const lettersOnly = core.replace(NOT_LETTER, '');
  if ([...lettersOnly].length >= MIN_BASE_LENGTH) variants.add(lettersOnly);
  return [...variants];
}

/** The shortest unit that, repeated, makes `text` (`text` itself when it is no repetition). */
export function repeatedUnit(text: string): string {
  const chars = [...text];
  for (let size = 1; size <= chars.length / 2; size += 1) {
    if (chars.length % size !== 0) continue;
    const unit = chars.slice(0, size).join('');
    if (unit.repeat(chars.length / size) === text) return unit;
  }
  return text;
}

const KEYBOARD_ROWS = ['`1234567890-=', 'qwertyuiop[]\\', "asdfghjkl;'", 'zxcvbnm,./'];
const KEYBOARD_NEIGHBOURS = new Map<string, Set<string>>();
for (const row of KEYBOARD_ROWS) {
  for (let i = 0; i < row.length; i += 1) {
    const near = new Set<string>();
    if (i > 0) near.add(row.charAt(i - 1));
    if (i + 1 < row.length) near.add(row.charAt(i + 1));
    KEYBOARD_NEIGHBOURS.set(row.charAt(i), near);
  }
}

/** Fewer distinct characters than this makes a password a pattern (`aaaa…`, `1212…`). */
export const MIN_DISTINCT_CHARACTERS = 5;
/** Steps a run may break (`9` to `0`, `p` to `a`) and still count as one keyboard or alphabet walk. */
const ALLOWED_BREAKS = 2;

/**
 * True for a password that is one simple pattern: very few distinct characters, or a walk along
 * the alphabet, the digits or a keyboard row (`123456789012345`, `qwertyuiopasdfg`, `zyxw…`).
 */
export function isSimplePattern(comparable: string): boolean {
  const chars = [...comparable.replace(/\s/gu, '')];
  if (new Set(chars).size < MIN_DISTINCT_CHARACTERS) return true;
  let breaks = 0;
  for (let i = 1; i < chars.length; i += 1) {
    const previous = chars[i - 1] ?? '';
    const current = chars[i] ?? '';
    const step = (current.codePointAt(0) ?? 0) - (previous.codePointAt(0) ?? 0);
    const predictable =
      Math.abs(step) <= 1 || (KEYBOARD_NEIGHBOURS.get(previous)?.has(current) ?? false);
    if (!predictable) {
      breaks += 1;
      if (breaks > ALLOWED_BREAKS) return false;
    }
  }
  return true;
}
