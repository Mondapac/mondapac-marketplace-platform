import { collapseRuns, compactForm, normaliseClaimText, tokenise } from './claim-text-matcher';
import { FORBIDDEN_TYPE_TEXT_WORDS } from './type-wording-data';

// The text rules every admin-written text of a certification type passes (design 5): plain text
// without markup, and no forbidden word. Shared by the revision's own texts and its requirements.

/** Each list entry as its token sequence after the matcher's normalisation and leet map. */
export function wordForms(text: string): string[] {
  return tokenise(normaliseClaimText(text)).map((token) => compactForm(token));
}

const FORBIDDEN_FORMS: readonly (readonly string[])[] = FORBIDDEN_TYPE_TEXT_WORDS.map(wordForms);
/** Each phrase with its separators removed and its runs folded: `guarantee` is `guarante`. */
const FORBIDDEN_COMPACT: readonly string[] = FORBIDDEN_FORMS.map((words) =>
  collapseRuns(words.join('')),
).filter((form) => form.length > 0);

/**
 * True when a run of whole words of the text, joined and with its runs folded, is a forbidden
 * phrase compacted the same way: `guaran-tee`, `g.u.a.r.a.n.t.e.e` and `guaaaranteed` are caught,
 * and the match never starts or ends inside a word, so `secure` never matches `cure`.
 */
function hasCompactedForbiddenRun(tokens: readonly string[]): boolean {
  for (let start = 0; start < tokens.length; start++) {
    let joined = '';
    for (let end = start; end < tokens.length; end++) {
      joined += tokens[end];
      const folded = collapseRuns(joined);
      if (FORBIDDEN_COMPACT.includes(folded)) return true;
      if (FORBIDDEN_COMPACT.every((form) => folded.length > form.length)) break;
    }
  }
  return false;
}

/**
 * True when the text holds a forbidden word or phrase (design 5): as whole words, or as a run of
 * whole words that reads as one once separators are removed and stretched letters folded.
 */
export function hasForbiddenTypeWord(text: string): boolean {
  let tokens: string[];
  try {
    tokens = wordForms(text);
  } catch {
    return true; // fails closed: a text the matcher cannot read is refused
  }
  return (
    FORBIDDEN_FORMS.some(
      (phrase) =>
        phrase.length > 0 &&
        tokens.some((_, start) => phrase.every((word, i) => tokens[start + i] === word)),
    ) || hasCompactedForbiddenRun(tokens)
  );
}

// Plain text: no markup, control or invisible characters (brief s5). The zero-width non-joiner
// and joiner stay allowed: Persian, Arabic and Indic scripts need them to spell words.
const hasMarkupOrControl = (s: string): boolean =>
  /[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Default_Ignorable_Code_Point}\u3164\uffa0\u2800]|\p{M}{4}/u.test(
    s,
  );
/** One line of plain text with a letter or digit, at most `max` UTF-16 units. */
export const textOk = (s: unknown, max: number): boolean =>
  typeof s === 'string' &&
  s.length <= max &&
  /[\p{L}\p{N}]/u.test(s) &&
  !hasMarkupOrControl(s.replace(/[\u200c\u200d]/gu, ''));

/** {@link textOk} for a text that may have line breaks (`\n` only; no other control character). */
export const multilineTextOk = (s: unknown, max: number): boolean =>
  typeof s === 'string' && s.length <= max && textOk(s.replaceAll('\n', ' '), max);
