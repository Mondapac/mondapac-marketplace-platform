/** The length of the reason an admin gives with a change of a setting, once its spaces are tidied. */
export const CHANGE_REASON_MIN = 10;
export const CHANGE_REASON_MAX = 300;

/** A character a reader cannot see: controls, half characters, direction marks; not the joiners. */
const HIDDEN = /[\p{Cc}\p{Cs}]|(?![\u200c\u200d])\p{Cf}/u;

/** Characters that take no visible place (joiners, fillers, blanks): they do not make a reason longer. */
const BLANK = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * A typed reason, tidied: runs of spaces and line breaks become one space. Null when it is too
 * short, too long, no text, or holds a character nobody can see.
 */
export function changeReasonOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const reason = raw.replace(/\s+/g, ' ').trim();
  const seen = [...reason.replace(BLANK, '').replace(/\s+/g, ' ').trim()].length;
  return HIDDEN.test(reason) || seen < CHANGE_REASON_MIN || [...reason].length > CHANGE_REASON_MAX
    ? null
    : reason;
}
