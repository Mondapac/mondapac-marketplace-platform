/** Zero-width non-joiner and joiner: part of the ordinary spelling of Persian and Hindi words. */
const JOINERS = /[\u200C\u200D]/gu;

/** A text without its joiners, for a check that must see through them. */
export const withoutJoiners = (text: string): string => text.replace(JOINERS, '');

/**
 * Whether a short text a person typed, a name or the words of a search, holds a character nobody can
 * see: a control, a direction mark, a zero-width space. The two joiners are let through, but not as
 * the whole text. `parsePlainText` is the stricter rule for content that is published.
 */
export function hasHiddenCharacter(text: string): boolean {
  // The text itself is tested: without a joiner between them, two halves of a character look whole.
  if (/[^\P{C}\u200C\u200D]/u.test(text)) return true;
  const seen = withoutJoiners(text);
  return seen !== text && seen.trim() === '';
}
