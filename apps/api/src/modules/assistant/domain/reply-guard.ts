import { hasClaimWord, hasLookAlikeScripts, holdsBlockedTerm } from '@mondapac/shared-kernel';
import { MASKED, maskPersonalData } from './personal-data';

/**
 * Why the guard removed part of a reply; the storefront shows its own fixed text for each:
 * - `see-cards`: a price, stock, delivery or minimum-order claim. Those are shown only on the
 *   cards the server built (plan section 5, guardrail 1).
 * - `see-certification`: a halal or other certification claim. Only the badge built from
 *   `evaluateClaim` says that (guardrail 2, ADR-0019 R1).
 */
export type GuardNotice = 'see-cards' | 'see-certification';

export interface GuardedReply {
  /** The sentences that passed, in order, as inert plain text. */
  readonly sentences: readonly string[];
  readonly notices: readonly GuardNotice[];
}

// Money: a currency sign or word next to a number, in either order; and any ISO 4217 code next
// to a number, upper case (so "12 pcs" stays), whatever the Market's currency.
const CURRENCY = String.raw`(?:[A-Z]{0,3}\$|€|£|¥|₹|₩|₪|₺|﷼|\b(?:cents?|dollars?|bucks|euros?|pounds?|yen|yuan|rupees?|ringgit|rials?|riyals?|dirhams?|dinars?|lira|won)\b|دلار|تومان|ریال|سنت|یورو|درهم|دینار)`;
const AMOUNT = String.raw`\p{Nd}[\p{Nd},.]*`;
const MONEY = new RegExp(`${CURRENCY}\\s*${AMOUNT}|${AMOUNT}\\s*${CURRENCY}`, 'iu');
const CODES = `(?:${Intl.supportedValuesOf('currency').join('|')})`;
const MONEY_CODE = new RegExp(`\\b${CODES}\\s*${AMOUNT}|${AMOUNT}\\s*${CODES}\\b`, 'u');

// Stock, delivery and minimum-order claims (the words, in the languages a buyer may use).
const LOGISTICS = new RegExp(
  [
    String.raw`\b(?:in|out of) stock\b`,
    String.raw`\bsold out\b`,
    String.raw`\bavailab(?:le|ility)\b`,
    String.raw`\b(?:only|just) \p{Nd}+ (?:left|remaining)\b`,
    String.raw`\b(?:deliver(?:y|ed|s)?|shipping|ships|arriv(?:e|es|al))\b`,
    String.raw`\bminimum order\b`,
    'موجود',
    'تحویل',
    'ارسال',
    'حداقل سفارش',
  ].join('|'),
  'iu',
);

// A discount or a rating stated by the model (buyer services, stage 4): the offers and rating
// cards carry them. A percentage next to a discount word ("20% off", "save 15%"), and a star
// figure ("4.5 stars", "rated 4.8", "4/5"). A plain percentage ("2% milk") stays.
const OFFER_OR_RATING = new RegExp(
  [
    String.raw`\p{Nd}+(?:[.,]\p{Nd}+)?\s*(?:%|percent|درصد)\s*(?:off|discount|cheaper|less|تخفیف)`,
    String.raw`\b(?:save|off|discount)\b[^.!?]{0,20}\p{Nd}+(?:[.,]\p{Nd}+)?\s*(?:%|percent)`,
    String.raw`تخفیف[^.!?]{0,20}\p{Nd}+\s*(?:%|درصد)`,
    String.raw`\p{Nd}(?:[.,]\p{Nd}+)?\s*(?:stars?\b|ستاره)`,
    // "4/5" as a score, never a date or a longer fraction ("2/5/2027", "12/5").
    String.raw`(?<![\p{Nd}/])\p{Nd}(?:[.,]\p{Nd}+)?\s*/\s*5\b(?!\s*/)`,
    String.raw`\p{Nd}(?:[.,]\p{Nd}+)?\s*(?:out\s+of|از)\s*(?:5|five|۵)(?![\p{L}\p{Nd}])`,
    String.raw`\b(?:one|two|three|four|five)[- ]stars?\b`,
    String.raw`★`,
    String.raw`\bhalf[- ]price\b|نصف\s*قیمت`,
    // A score, not an age rating ("rated 18+").
    String.raw`\brated\s+[1-5](?:[.,]\p{Nd}+)?(?![\p{Nd}+])`,
  ].join('|'),
  'iu',
);

// Inert rendering (R9): no markup, links or images reach the buyer from a model.
const MARKDOWN_IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const MARKDOWN_LINK = /\[([^\]]*)\]\([^)]*\)/g;
const TAG = /<[^>]*>/g;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/giu;
const EMAIL_LIKE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const MARKUP_CHARACTERS = /[*_`#>|~]/g;
// A bare domain (an off-platform address without a scheme), with any path (Hassan, M1).
const BARE_DOMAIN = /\b[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}\b(?:\/\S*)?/gu;
// Controls and format characters, except the Persian zero-width non-joiner and line breaks.
const INVISIBLE = /(?![\n\u200C])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{DI}]/gu;

// A sentence ends at . ! ? or ؟ followed by a space, or at a line break ("$12.50" stays whole).
const SENTENCE_BREAK = /(?<=[.!?؟])\s+|\n+/u;

/** One reply is at most this long once checked; a longer one is cut at a sentence. */
export const MAX_REPLY_CHARACTERS = 1200;

function inert(text: string): string {
  // Phone numbers and other runs of 8 or more digits go too: no off-platform contact (M1).
  return maskPersonalData(text)
    .replaceAll(MASKED, ' ')
    .replace(MARKDOWN_IMAGE, ' ')
    .replace(MARKDOWN_LINK, '$1')
    .replace(TAG, ' ')
    .replace(URL_LIKE, ' ')
    .replace(EMAIL_LIKE, ' ')
    .replace(BARE_DOMAIN, ' ')
    .replace(MARKUP_CHARACTERS, ' ')
    .replace(INVISIBLE, '');
}

/**
 * The server check on a model's reply (plan section 5, guardrails 1 and 2; ADR-0019 R1 and R9).
 * The model is told never to state these, and its tools never give it a price or stock figure,
 * so any sentence that does is dropped whole and replaced by a notice that sends the buyer to the
 * card or the badge. The rest is made inert: markup, links, addresses and invisible characters
 * are removed, so the storefront shows plain text only. Deterministic; fails closed (a sentence
 * that matches is dropped even when the claim might be harmless). A sentence with a word of the
 * Market's blocked words that acts in the assistant (`blockedTerms`, unified blocked words phase
 * 5, design section 4) is dropped too, without a notice: nothing says why, and the word is never
 * echoed.
 */
export function guardReply(text: string, blockedTerms: readonly string[] = []): GuardedReply {
  const sentences: string[] = [];
  const notices = new Set<GuardNotice>();
  let length = 0;
  for (const part of inert(text).split(SENTENCE_BREAK)) {
    const sentence = part.replace(/\s+/gu, ' ').trim();
    if (sentence.length === 0 || !/[\p{L}\p{N}]/u.test(sentence)) continue;
    if (blockedTerms.length > 0 && holdsBlockedTerm(sentence, blockedTerms)) continue;
    if (hasClaimWord(sentence) || hasLookAlikeScripts(sentence)) {
      notices.add('see-certification');
      continue;
    }
    if (
      MONEY.test(sentence) ||
      MONEY_CODE.test(sentence) ||
      LOGISTICS.test(sentence) ||
      OFFER_OR_RATING.test(sentence)
    ) {
      notices.add('see-cards');
      continue;
    }
    if (length + sentence.length > MAX_REPLY_CHARACTERS) break;
    sentences.push(sentence);
    length += sentence.length + 1;
  }
  // A word split across sentences ("h. a. l. a. l.") is read again over the whole kept reply.
  if (sentences.length > 0 && hasClaimWord(sentences.join(' '))) {
    return { sentences: [], notices: ['see-certification'] };
  }
  // The same for a blocked word split across sentences.
  if (
    sentences.length > 0 &&
    blockedTerms.length > 0 &&
    holdsBlockedTerm(sentences.join(' '), blockedTerms)
  ) {
    return { sentences: [], notices: [...notices] };
  }
  return { sentences, notices: [...notices] };
}

/**
 * Whether a short text carries nothing the guard would drop or change: no certification, price,
 * stock, delivery, contact, link or markup. Used for list lines the model passes to a tool, which
 * reach the buyer on a card and so must pass the same checks as a reply (ADR-0019 R1, R9).
 */
export function isClaimFree(text: string): boolean {
  if (hasClaimWord(text) || hasLookAlikeScripts(text)) return false;
  const guarded = guardReply(text);
  return (
    guarded.notices.length === 0 &&
    guarded.sentences.length === 1 &&
    guarded.sentences[0] === text.trim() &&
    maskPersonalData(text) === text
  );
}
