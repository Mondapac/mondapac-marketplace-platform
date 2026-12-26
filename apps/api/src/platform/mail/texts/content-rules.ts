import { compileBlockedTerms, foldForBlockedTerms, hasClaimWord } from '@mondapac/shared-kernel';

// What an edited text of a mail may say (email texts plan PR 1.1, design section 7). Pure; it knows no
// mail: `edited-text.ts` hands it the parts of a mail in their order. The rules hold when a text is
// published and each time a mail is composed, so they are strict where a mistake would hurt a reader.
// A sentence that the code's own text has, word for word, in the same part is never a problem.

export type ContentProblemCode =
  /** A letter or digit that is not a plain English one. Translations are written elsewhere. */
  | 'content.letters'
  /** A link, a web or email address, a phone number, a name on a message service. */
  | 'content.address'
  | 'content.markup'
  /** Asks for a code, a password or payment details. */
  | 'content.secret'
  /** Asks the reader to answer the mail: nobody reads the answers. */
  | 'content.reply'
  /** Tells the reader to pass over a warning. */
  | 'content.warning-undone'
  | 'content.brand'
  | 'content.claim'
  | 'content.advertising'
  /** An amount, a percentage or, in marketing, a date typed by hand: only the platform fills those in. */
  | 'content.fixed-offer'
  /** Asks for money: what somebody has to pay stands on a page behind the sign-in, never in a text. */
  | 'content.payment'
  /** Says what was decided about the reader's account: only the locked parts do. */
  | 'content.decision'
  /** Gives a reason beside the locked line with the real one. */
  | 'content.reason'
  /** Says what a certificate counts for or what the offers show: only the locked parts do. */
  | 'content.badge';

export type ContentWarningCode =
  'subject.long' | 'content.exclamation' | 'content.emoji' | 'content.promotional';

/** One part of the mail as it would be sent. */
export interface WrittenPart {
  readonly id: string;
  readonly text: string;
  /** The code's own words of the part; null for a paragraph that the admin added. */
  readonly original: string | null;
}

/** What the mail is, as far as the rules go by it. */
export interface MailKind {
  readonly isMarketing: boolean;
  /** It is about an account, a listing or the work of admins, so no word of it is about paying. */
  readonly isWithoutMoney: boolean;
  /** It tells about an account, an application or a certificate: only its locked parts say what was decided. */
  readonly isAboutDecision: boolean;
  /** It is about a certificate that the badges of a seller's offers rest on. */
  readonly isAboutCertificate: boolean;
  /** A locked line gives the reason that an admin wrote. */
  readonly hasReason: boolean;
}

export interface ContentProblem {
  readonly code: ContentProblemCode;
  readonly part: string;
}

/** The links of a mail are its buttons; a web address in a text is what a fake mail has. */
const ADDRESS =
  /:\/\/|www\.|@|[^\s.]\.\p{L}[\p{L}\p{M}]+|\b\d{1,3}(?:\.\d{1,3}){3}\b|\bdot(?:\s?(?:com|net|org))?\b|\s\.\s*\p{L}|\p{L}\u00b7\p{L}|[.,]\s+(?:com|net|org|au|io|xyz|biz)\b|[([{]\s*(?:at|\.)\s*[)\]}]|\b(?:whats\s?app|telegram|we\s?chat|messenger|viber)\b/iu;
/** The endings that are words too: a sentence starts with a capital, a cut web address does not. */
const CUT_ADDRESS = /\.\s+(?:click|shop|store|app|info|link|site|online|co|me)\b/u;
/** Six digits or more, whatever stands between them: a phone, card or account number. */
const LONG_NUMBER = /\d(?:[^\p{L}\p{N}]{0,8}\d){5,}/u;
/** "9:00 - 17:30" is no number. */
const TIME_RANGE = /\b(?:[01]?\d|2[0-3]):[0-5]\d\s?[-\u2013]\s?(?:[01]?\d|2[0-3]):[0-5]\d\b/gu;
const holdsAddress = (text: string): boolean =>
  ADDRESS.test(text) || CUT_ADDRESS.test(text) || LONG_NUMBER.test(text.replace(TIME_RANGE, 'x'));
const MARKUP = /[<>]|&(?:#\w+|\w+);|\]\(/u;
/** Control, format and private characters, and what is drawn as nothing (Hangul fillers, blank Braille). */
export const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\uFFFC\u{1D159}]/u;

/** The letters left when the accents are taken off. One that does not come apart (\u00f8) hides a word. */
const ENGLISH_LETTER = /^[a-z]$/iu;
/** Every other sign a text may have; emoji too, but not the ones that are letters in a box or a ring. */
const PLAIN_SIGN =
  /[\s.,;:!?'"()[\]{}<>@&%/\\|+*#=_~^`\u2010-\u2015\u2018-\u201f\u2022\u2026\u00b0\u00b7\u00d7\p{Sc}\p{Emoji_Modifier}-]/u;
const EMOJI = /\p{Extended_Pictographic}/u;
const BOXED_LETTER = /[\u00a9\u00ae\u2100-\u214f\u2460-\u24ff\u3200-\u32ff\u{1f100}-\u{1f2ff}]/u;
const isPlainSign = (sign: string): boolean =>
  PLAIN_SIGN.test(sign) || (EMOJI.test(sign) && !BOXED_LETTER.test(sign));
const BRAND = /monda[\s._-]?pa[ck]+/giu;

/** Payment details and one-time codes nobody ever has to name in a mail. */
const NEVER_NAMED = compileBlockedTerms([
  'cvv',
  'cvc',
  'card number',
  'card details',
  'bank details',
  'bank account',
  'bank transfer',
  'account number',
  'bsb',
  'payid',
  'pay id',
  'gift card',
  'gift cards',
  'wire transfer',
  'bitcoin',
  'crypto',
  'otp',
]);
const SECRETS = compileBlockedTerms([
  'password',
  'passwords',
  'pass word',
  'passcode',
  'pass code',
  'passphrase',
  'pin',
  'code',
  'codes',
  'card',
  'credentials',
  'login details',
  'log in details',
  'sign in details',
  'sign-in details',
  // The pickup code is "the four digits" too.
  'digit',
  'digits',
  'figure',
  'figures',
  'number',
  'numbers',
  'numeral',
  'numerals',
]);
/** Numbers that are no secret. */
const KNOWN_NUMBER = /\b(?:order|tracking) numbers?\b/gu;
const ASKS = compileBlockedTerms([
  'answer',
  'ask',
  'call',
  'confirm',
  'disclose',
  'email',
  'enter',
  'fill in',
  'forward it',
  'forward the',
  'forward us',
  'forward your',
  'give',
  'giving',
  'hand',
  'let us know',
  'message',
  'must have',
  'need',
  'needs',
  'pass',
  'paste',
  'phone',
  'post',
  'provide',
  'providing',
  'quote',
  'read',
  'reply',
  'required',
  'respond',
  'reveal',
  'ring',
  'say',
  'send',
  'sending',
  'share',
  'sharing',
  'show',
  'submit',
  'supply',
  'tell',
  'telling',
  'text',
  'type',
  'validate',
  'verify',
  'what is',
  "what's",
  'whats',
  'write',
]);
/** How a sentence speaks of a secret that another one names. */
const POINTERS = compileBlockedTerms(['it', 'one', 'them', 'these', 'this', 'that', 'those']);
const REPLIES = compileBlockedTerms([
  'answer this email',
  'answer this message',
  'answer this mail',
  'email back',
  'email us',
  'e-mail us',
  'reply and',
  'reply by',
  'reply directly',
  'reply here',
  'reply now',
  'reply to',
  'reply with',
  'replying to',
  'respond by',
  'respond to this',
  'respond with',
  'send us an email',
  'send us an e-mail',
  'write back',
  'write to us',
]);
const DISMISSALS = compileBlockedTerms([
  'disregard',
  'does not apply',
  'do not apply',
  'do not worry about',
  "don't worry about",
  'forget',
  'ignore',
  'no longer applies',
  'no longer apply',
  'no longer true',
  'no longer valid',
  'not true',
  'not valid',
  'out of date',
  'outdated',
  'pay no attention',
  'skip',
]);
const WARNINGS = compileBlockedTerms([
  'above',
  'advice',
  'below',
  'decision',
  'following',
  'line',
  'next sentence',
  'note',
  'notice',
  'reason',
  'reminder',
  'rest',
  'rule',
  'rules',
  'sentence',
  'warning',
  'warnings',
]);
const ADVERTISING = compileBlockedTerms([
  'bargain',
  'bargains',
  'buy now',
  'cashback',
  'coupon',
  'coupons',
  'discount',
  'discounted',
  'discounts',
  'flash sale',
  'free delivery',
  'free shipping',
  'half price',
  'limited time',
  'on sale',
  'order now',
  'percent off',
  'promo',
  'promo code',
  'promotion',
  'promotions',
  'sale ends',
  'shop now',
  'special offer',
  'special offers',
  'voucher',
  'vouchers',
]);
const PRICE_CUT = /[%\d]\s*off\b/iu;
/** "$5", "AUD 5", "5 dollars", "20%", "twenty per cent", "half off". */
const AMOUNT =
  /\p{Sc}\s*\d|\baud\s*\d|\d[\s-]*(?:\p{Sc}|%|pct\b|aud\b|cents\b)|\b(?:per\s?cent|dollars?|bucks)\b|\bhalf[\s-](?:price|off)\b/iu;
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** "25 December", "Dec. 25", "December the 25th", "on the 25th", "25/12"; not "24/7". */
const DATE = new RegExp(
  `\\d(?:st|nd|rd|th)?[\\s-]*(?:of\\s+)?${MONTH}\\b|\\b${MONTH}[\\s.-]+(?:the\\s+)?\\d|\\bthe\\s+\\d{1,2}(?:st|nd|rd|th)\\b|\\b(?!24/7\\b)\\d{1,2}/\\d{1,2}\\b`,
  'iu',
);
/** What an offer gives and until when, typed by hand. "may" is the month only with a capital. */
const holdsOffer = (text: string, isMarketing: boolean): boolean => {
  const figures = withoutAccents(text.replace(SLOT, ' '));
  if (AMOUNT.test(figures)) return true;
  return isMarketing && (PRICE_CUT.test(figures) || DATE.test(figures.replace(/\bmay\b/gu, ' ')));
};
const PROMOTIONAL = compileBlockedTerms([
  'best price',
  'best prices',
  'deal',
  'deals',
  "don't miss",
  'exclusive',
  'free',
  'hurry',
  'new arrivals',
  'offer',
  'offers',
  'sale',
  'save',
  'shop',
]);

/** What a fake mail asks for, in any mail that is not marketing. */
const DEMANDS = compileBlockedTerms([
  'arrears',
  'cash',
  'debt',
  'debts',
  'deposit',
  'fee',
  'fees',
  'invoice',
  'invoices',
  'outstanding',
  'overdue',
  'owe',
  'owed',
  'owing',
  'pay a',
  'pay cash',
  'pay for',
  'pay now',
  'pay the',
  'pay to',
  'pay us',
  'pay your',
  'payment due',
  'payment is due',
  'penalty',
  'settle',
  'unpaid',
]);
const MONEY = compileBlockedTerms([
  'a fine',
  'balance',
  'bill',
  'charge',
  'charged',
  'charges',
  'cost',
  'costs',
  'funds',
  'money',
  'paid',
  'pay',
  'payable',
  'paying',
  'payment',
  'payments',
  'price',
  'purchase',
  'remit',
  'subscription',
  'top up',
  'transfer',
]);
const DECISIONS = compileBlockedTerms([
  'accepted',
  'approved',
  'banned',
  'blocked',
  'closed',
  'declined',
  'deleted',
  'is active',
  'is live',
  'is open',
  'lifted',
  'mistake',
  'new orders',
  'no review',
  'open again',
  'order from you',
  'receive orders',
  'refused',
  'reinstated',
  'rejected',
  'sell',
  'selling',
  'suspended',
  'take orders',
  'taking orders',
  'trading',
  'turned down',
  'unsuspended',
  'verified',
]);
const REASONS = compileBlockedTerms([
  'because',
  'cause',
  'complaints',
  'due to',
  'mondapac says',
  'owing to',
  'reason',
  'reasons',
  'since your',
]);

/** Only the platform says that something has a badge (ADR-0010), so no text of any mail names one. */
const BADGE = compileBlockedTerms([
  'badge',
  'badged',
  'badges',
  'emblem',
  'emblems',
  'trust mark',
  'trust marks',
  'trustmark',
  'trustmarks',
]);
/** What a certificate counts for, what the offers show, and that nobody has to renew. */
const BADGES = compileBlockedTerms([
  'accept it',
  'another year',
  'badge',
  'badged',
  'badges',
  'certification',
  'certified',
  'check mark',
  'compliant',
  'confirmed',
  'count again',
  'counts again',
  'displayed',
  'do not have to renew',
  'do not need to renew',
  'do nothing',
  "don't have to renew",
  "don't need to renew",
  'dont',
  'emblem',
  'enough',
  'extended',
  'ignore',
  'in force',
  'label',
  'labels',
  'logo',
  'logos',
  'mark',
  'marked',
  'marks',
  'more time',
  'need not renew',
  'never have to',
  'next year',
  'no action needed',
  'no need to renew',
  'no renewal',
  'not renew',
  'not required',
  'nothing to do',
  'now counts',
  'offers carry',
  'offers display',
  'offers keep',
  'offers now show',
  'offers show',
  'offers still show',
  'optional',
  'products carry',
  'products display',
  'products show',
  'recognised',
  'recognized',
  'renew it for you',
  'renewed automatically',
  'renews automatically',
  'renews itself',
  'seal',
  'seals',
  'see it on',
  'show it',
  'shown again',
  'stamp',
  'sticker',
  'still counts',
  'symbol',
  'tick',
  'tick mark',
  'trust mark',
  'valid',
]);

/** What a mail says only in its locked parts, or not at all. */
const inKind = (kind: MailKind): readonly (readonly [ContentProblemCode, Matcher])[] => [
  ...(kind.isMarketing ? [] : [['content.payment', DEMANDS] as const]),
  ...(kind.isWithoutMoney ? [['content.payment', MONEY] as const] : []),
  ...(kind.isAboutDecision ? [['content.decision', DECISIONS] as const] : []),
  ...(kind.hasReason ? [['content.reason', REASONS] as const] : []),
  ['content.badge', BADGE],
  ...(kind.isAboutCertificate ? [['content.badge', BADGES] as const] : []),
];

const SLOT = /\{\w+\}/gu;
/** Letters set apart ("p a s s", "p.a.s.s", "p/a/s/s"). */
export const APART = /(?<![\p{L}\p{N}])(?:\p{L}[\s.,/_*-]{1,3}){2,}\p{L}(?![\p{L}\p{N}])/gu;
const DIGIT_AS_LETTER: Readonly<Record<string, string>> = { 3: 'e', 4: 'a', 5: 's', 7: 't' };

/** An accent changes no word: "c\u00f6de" reads as "code". */
const withoutAccents = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');

/** The ways the words of a text can be read: as written, and with its disguises taken off. */
function readingsOf(text: string): readonly string[] {
  const plain = foldForBlockedTerms(withoutAccents(text.replace(SLOT, ' ')))
    .replace(/[‘’]/gu, "'")
    .replace(KNOWN_NUMBER, 'reference');
  const joined = plain
    .replace(APART, (letters) => letters.replace(/[\s.,/_*-]/gu, ''))
    .replace(/(?<=\p{L})[3457]|[3457](?=\p{L})/gu, (digit) => DIGIT_AS_LETTER[digit]!);
  return joined === plain ? [plain] : [plain, joined];
}

interface Sentence {
  readonly part: string;
  /** False for a sentence of the code itself. */
  readonly isOwn: boolean;
  readonly text: string;
  readonly readings: readonly string[];
}

/** In the letters and signs that everything is compared in; the ideographic full stop is a dot too. */
const sentencesOf = (text: string): readonly string[] =>
  text
    .normalize('NFKC')
    .replaceAll('\u3002', '.')
    .trim()
    .split(/(?<=[.!?:])\s+/u)
    .map((sentence) => sentence.replace(/\s+/gu, ' '))
    .filter((sentence) => sentence !== '');

function sentencesOfMail(parts: readonly WrittenPart[]): readonly Sentence[] {
  return parts.flatMap(({ id, text, original }) => {
    const known = new Set(original === null ? [] : sentencesOf(original));
    return sentencesOf(text).map((sentence) => ({
      part: id,
      isOwn: !known.has(sentence),
      text: sentence,
      readings: readingsOf(sentence),
    }));
  });
}

type Matcher = Pick<ReturnType<typeof compileBlockedTerms>, 'holds'>;
const holds = (matcher: Matcher, sentence: Sentence): boolean =>
  sentence.readings.some((reading) => matcher.holds(reading));
/** The words of neighbours read as one text, so that a phrase cut in two is seen. */
const holdsTogether = (matcher: Matcher, sentences: readonly Sentence[]): boolean =>
  matcher.holds(
    sentences.map(({ readings }) => readings.at(-1)!.replace(/[.!?:]$/u, '')).join(' '),
  );

/** How many sentences are read together: a question and what it asks for may stand apart. */
const NEIGHBOURS = 3;

/** What is wrong with one sentence of the admin, whatever stands beside it. */
function problemsAlone(sentence: Sentence, isMarketing: boolean): readonly ContentProblemCode[] {
  const { text } = sentence;
  const filled = text.replace(SLOT, 'x');
  const codes: ContentProblemCode[] = [];
  const outsideSlots = text.replace(SLOT, ' ');
  // Invisible characters are refused as such (`edited-text.ts`).
  const signs = [...outsideSlots.normalize('NFC')].filter((sign) => !HIDDEN.test(sign));
  if (
    signs.some((sign) =>
      /[\p{L}\p{M}\p{N}]/u.test(sign)
        ? !/[0-9]/u.test(sign) && !ENGLISH_LETTER.test(sign.normalize('NFD')[0]!)
        : !isPlainSign(sign),
    )
  ) {
    codes.push('content.letters');
  }
  if (holdsAddress(withoutAccents(filled))) codes.push('content.address');
  if (MARKUP.test(outsideSlots)) codes.push('content.markup');
  const brands = withoutAccents(outsideSlots).match(BRAND) ?? [];
  const wellSpelled = outsideSlots.match(BRAND)?.filter((name) => name === 'Mondapac') ?? [];
  if (brands.length !== wellSpelled.length) {
    codes.push('content.brand');
  }
  if (holds(REPLIES, sentence)) codes.push('content.reply');
  if (holdsOffer(outsideSlots, isMarketing)) codes.push('content.fixed-offer');
  if (
    !isMarketing &&
    (holds(ADVERTISING, sentence) || PRICE_CUT.test(withoutAccents(outsideSlots)))
  ) {
    codes.push('content.advertising');
  }
  return codes;
}

/** What an admin's sentence says together with the sentences around it. */
function problemsTogether(
  near: readonly Sentence[],
  kind: MailKind,
): readonly ContentProblemCode[] {
  const { isMarketing } = kind;
  const own = near.filter(({ isOwn }) => isOwn);
  const codes: ContentProblemCode[] = [];
  const anyHolds = (matcher: Matcher, among: readonly Sentence[]) =>
    among.some((sentence) => holds(matcher, sentence));
  if (
    anyHolds(NEVER_NAMED, own) ||
    holdsTogether(NEVER_NAMED, own) ||
    (anyHolds(SECRETS, own) && anyHolds(ASKS, near))
  ) {
    codes.push('content.secret');
  }
  if (anyHolds(DISMISSALS, own) && anyHolds(WARNINGS, own)) codes.push('content.warning-undone');
  // "Top, up", "top-up" and "do (not) pay" are read without the signs, "ba-dge" also as one word.
  const unsigned = own.map((sentence) => ({
    ...sentence,
    readings: sentence.readings.flatMap((reading) =>
      [reading.replace(/(?<=\p{L})[/()\u2010-\u2015-]+(?=\p{L})/gu, ''), reading].map((words) =>
        words.replace(/[\s,;:/()[\]*\u2010-\u2015-]+/gu, ' ').trim(),
      ),
    ),
  }));
  for (const [code, matcher] of inKind(kind)) {
    if (anyHolds(matcher, unsigned) || holdsTogether(matcher, unsigned)) codes.push(code);
  }
  const words = own.map(({ text }) => text).join(' ');
  if (holdsAddress(withoutAccents(words.replace(SLOT, 'x')))) codes.push('content.address');
  if (holdsOffer(words, isMarketing)) codes.push('content.fixed-offer');
  if (holdsTogether(REPLIES, own)) codes.push('content.reply');
  if (!isMarketing && holdsTogether(ADVERTISING, own)) codes.push('content.advertising');
  if (hasClaimWord(words.replace(SLOT, ' '))) {
    codes.push('content.claim');
  }
  return codes;
}

/**
 * The problems of the sentences an admin wrote, each once per part. `parts` is the whole mail in its
 * order, the locked parts too: what they say decides what the sentence beside them means.
 */
export function contentProblems(
  parts: readonly WrittenPart[],
  kind: MailKind,
): readonly ContentProblem[] {
  const sentences = sentencesOfMail(parts);
  const speaksOfSecret = sentences.some((sentence) => holds(SECRETS, sentence));
  const found = new Map<string, ContentProblem>();
  const report = (code: ContentProblemCode, part: string) =>
    found.set(`${part} ${code}`, { code, part });
  sentences.forEach((sentence, index) => {
    if (!sentence.isOwn) return;
    for (const code of problemsAlone(sentence, kind.isMarketing)) report(code, sentence.part);
    // "Send it to us" in a mail that names a code, wherever it does.
    if (speaksOfSecret && holds(ASKS, sentence) && holds(POINTERS, sentence)) {
      report('content.secret', sentence.part);
    }
    for (let first = index - NEIGHBOURS + 1; first <= index; first += 1) {
      const near = sentences.slice(Math.max(0, first), first + NEIGHBOURS);
      for (const code of problemsTogether(near, kind)) report(code, sentence.part);
    }
  });
  return [...found.values()];
}

/** A longer subject is cut off on many phones. */
const LONG_SUBJECT = 60;

/** What is allowed but worth a second look, for the parts an admin changed. */
export function contentWarnings(
  parts: readonly (WrittenPart & { readonly isSubject: boolean })[],
): readonly { readonly code: ContentWarningCode; readonly part: string }[] {
  return parts.flatMap(({ id, text, original, isSubject }) => {
    if (text === original) return [];
    const codes: ContentWarningCode[] = [];
    if (isSubject && text.length > LONG_SUBJECT) codes.push('subject.long');
    if (text.includes('!')) codes.push('content.exclamation');
    if (/\p{Extended_Pictographic}/u.test(text)) codes.push('content.emoji');
    if (readingsOf(text).some((reading) => PROMOTIONAL.holds(reading))) {
      codes.push('content.promotional');
    }
    return codes.map((code) => ({ code, part: id }));
  });
}
