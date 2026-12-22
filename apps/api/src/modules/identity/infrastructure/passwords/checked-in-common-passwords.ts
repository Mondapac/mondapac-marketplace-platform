import type { CommonPasswordList } from '../../application/ports/common-password-list';
import { COMMON_PASSWORD_BASES, COMMON_PASSWORDS } from './common-passwords.data';
import { isSimplePattern, passwordBases, repeatedUnit } from './password-bases';

/**
 * A base is compared only when it is at least this share of the password's code points, so a
 * short word inside a long random string (`8472910384abc19`) is not refused (Hassan, PR 1504
 * finding 2). `Summer2024!!!!!!` (6 of 16) is still compared.
 */
const MIN_SHARE = 0.3;
/** Letters that may be cut from the two ends of a base, together. */
const MAX_CUT = 2;
/** A cut base is compared only when it keeps this many letters and this share of the password. */
const MIN_CUT_LENGTH = 4;
const MIN_CUT_SHARE = 0.4;

/**
 * Digits and separators alone, shorter than this many code points, are refused: a date, a phone
 * number or another number (`12/05/1985`) is quickly guessed. Only a customer minimum below 15
 * lets such a password reach this check.
 */
const MIN_NUMBER_LENGTH = 15;
const ONLY_NUMBER = /^[\p{N}\p{P}\p{S}\s]*$/u;

/** Splits the checked-in base lines (bases separated by single spaces) into one set. */
function baseSet(lines: readonly string[]): ReadonlySet<string> {
  const set = new Set<string>();
  for (const line of lines) for (const base of line.split(' ')) if (base) set.add(base);
  return set;
}

/**
 * The {@link CommonPasswordList} over the checked-in data file (identity design 6.5). A password
 * counts as common when any of these holds:
 * - it is on the list as typed (entries of 10 or more code points; shorter ones fail on length);
 * - its base (see `password-bases.ts`), or the unit its base repeats, is the base of any
 *   entry of the full list: a common word or password with digits, symbols, separators or
 *   character substitutions around or inside it, like `Password123456!` or `P@ssw0rd-2024!!`;
 * - the same, with one or two letters cut from the ends of the base (`Password123456!x`);
 * - its base is one short unit repeated (`abcabcabc…`);
 * - it is one simple pattern: very few distinct characters, or a keyboard or alphabet walk.
 * - it holds no letter and is shorter than 15 code points (a date or a phone number).
 * A base is compared only when it is a fair share of the password (see MIN_SHARE), or when the
 * digits and symbols around it are themselves a simple pattern.
 * Every place that sets a password (sign-up, invitations, reset, change; admin, seller and
 * customer) checks through this one list, so the rule is the same everywhere.
 */
export class CheckedInCommonPasswords implements CommonPasswordList {
  readonly #entries: ReadonlySet<string>;
  readonly #bases: ReadonlySet<string>;

  constructor(
    entries: readonly string[] = COMMON_PASSWORDS,
    baseLines: readonly string[] = COMMON_PASSWORD_BASES,
  ) {
    this.#entries = new Set(entries);
    this.#bases = baseSet(baseLines);
  }

  isCommon(comparable: string): boolean {
    if (this.#entries.has(comparable)) return true;
    if (isSimplePattern(comparable)) return true;
    if ([...comparable].length < MIN_NUMBER_LENGTH && ONLY_NUMBER.test(comparable)) return true;
    // The share leaves whitespace out, and does not apply when what surrounds the word is
    // itself simple (`Dog12345678901234`, `P a s s w o r d 1 2 3 4 5 6`; Hassan, finding 7).
    const length = [...comparable.replace(/\s/gu, '')].length;
    const decoration = comparable.replace(/[\p{L}\s]/gu, '');
    const anyShare = isSimplePattern(decoration);
    const shareOf = (count: number, min: number) => anyShare || count >= min * length;
    for (const base of passwordBases(comparable)) {
      const letters = [...base];
      if (shareOf(letters.length, MIN_SHARE) && this.#isCommonBase(base)) return true;
      // One or two letters added at an end do not hide the word (Hassan, PR 1504 finding 1:
      // `Password123456!x`, `xPassword123456!`).
      for (let front = 0; front <= MAX_CUT; front += 1) {
        for (let back = 0; back <= MAX_CUT - front; back += 1) {
          if (front + back === 0) continue;
          const cut = letters.slice(front, letters.length - back);
          if (cut.length < MIN_CUT_LENGTH || !shareOf(cut.length, MIN_CUT_SHARE)) continue;
          if (this.#isCommonBase(cut.join(''))) return true;
        }
      }
    }
    return false;
  }

  #isCommonBase(base: string): boolean {
    if (this.#bases.has(base)) return true;
    const unit = repeatedUnit(base);
    return unit !== base && ([...unit].length <= 3 || this.#bases.has(unit));
  }
}
