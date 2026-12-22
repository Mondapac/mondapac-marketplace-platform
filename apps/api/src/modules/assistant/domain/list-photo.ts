import { MAX_BASKET_ITEMS } from './plan-basket';

// A buyer's photo of a handwritten or printed shopping list (buyer assistant stage 3, S3-B2;
// ADR-0062). One model call with the photo and no tools: the model only copies the lines it sees
// into a fixed JSON shape; the server parses that answer strictly, cuts it to the limits and strips
// control and direction characters. The buyer then sees "This is how I read your list", corrects
// it, and sends it as an ordinary message, which the basket planner reads like a typed list. So a
// misread line never reaches a basket without the buyer having seen it. The photo and the answer
// are never stored or logged.

/** Bump when the instructions or the answer's shape change: an evaluation pass is bound to it. */
export const LIST_PHOTO_PROMPT_VERSION = 'buyer-list-photo-1';

/** The largest photo the route takes (the widget shrinks the buyer's photo to a JPEG first). */
export const LIST_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
/** The longest side of the photo the model gets (enough for handwriting, bounded in cost). */
export const LIST_PHOTO_LONGEST_SIDE = 1568;
/** A photo whose longest side is shorter than this is refused as too small to read. */
export const LIST_PHOTO_MIN_SIDE = 300;
/** The most lines kept from one photo: the planner's own list limit. */
export const LIST_PHOTO_MAX_ITEMS = MAX_BASKET_ITEMS;
/** One line's text, as the planner takes it. */
export const LIST_ITEM_MAX_CHARS = 80;
export const LIST_PHOTO_MAX_OUTPUT_TOKENS = 2_000;

/** How sure the model is that it read a line right; `low` lines are marked "not sure". */
export const CONFIDENCES = ['high', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/** One line of the list as read. Numbers and units only as written; nothing is converted. */
export interface ListItem {
  readonly text: string;
  /** The amount written on the line (1 to 999), or null when none was written. */
  readonly quantity: number | null;
  /** The unit written with the amount ("kg", "pack", "دانه"...), or null. */
  readonly unit: string | null;
  readonly confidence: Confidence;
}

/**
 * Whether a character must not reach a line: a control character, a bidi override or isolate, a
 * line or paragraph separator, or a zero-width mark other than the non-joiner Persian needs, or a
 * markup character (the widget renders text only, R9; this is defence in depth).
 */
function unsafe(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200b ||
    (code >= 0x200d && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff ||
    code === 0x3c ||
    code === 0x3e
  );
}

/** Clean text: unsafe characters out, spaces collapsed, NFC, cut to `max` characters. */
export function cleanText(raw: string, max: number): string {
  const kept = Array.from(raw.normalize('NFC'))
    .map((char) => (unsafe(char.codePointAt(0) ?? 0) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(kept).slice(0, max).join('').trim();
}
