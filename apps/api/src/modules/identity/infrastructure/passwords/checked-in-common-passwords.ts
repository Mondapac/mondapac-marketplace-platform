import type { CommonPasswordList } from '../../application/ports/common-password-list';
import { COMMON_PASSWORD_BASES, COMMON_PASSWORDS } from './common-passwords.data';
import { isSimplePattern, passwordBases, repeatedUnit } from './password-bases';

/** Splits the checked-in base lines (bases separated by single spaces) into one set. */
function baseSet(lines: readonly string[]): ReadonlySet<string> {
  const set = new Set<string>();
  for (const line of lines) for (const base of line.split(' ')) if (base) set.add(base);
  return set;
}

/**
 * The {@link CommonPasswordList} over the checked-in data file (identity design 6.5). A password
 * counts as common when any of these holds:
 * - it is on the list as typed (entries of 15 or more code points; shorter ones fail on length);
 * - its base (see `password-bases.ts`), or the unit its base repeats, is the base of any
 *   entry of the full list: a common word or password with digits, symbols, separators or
 *   character substitutions around or inside it, like `Password123456!` or `P@ssw0rd-2024!!`;
 * - its base is one short unit repeated (`abcabcabc…`);
 * - it is one simple pattern: very few distinct characters, or a keyboard or alphabet walk.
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
    for (const base of passwordBases(comparable)) {
      if (this.#bases.has(base)) return true;
      const unit = repeatedUnit(base);
      if (unit !== base && ([...unit].length <= 3 || this.#bases.has(unit))) return true;
    }
    return false;
  }
}
