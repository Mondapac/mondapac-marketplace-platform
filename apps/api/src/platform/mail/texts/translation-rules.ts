import { APART } from './content-rules';
import type { MailPart } from './mail-parts';
import { mailDefinition, MAILS, type RegisteredMailId } from './mail-registry';

// What the translation of a mail's text may say, and which ones two people stand behind (email texts plan
// PR 1.3). Pure. The English was checked by `content-rules.ts` or comes from the code, so a translation is
// held against it: it may not bring a link, an address or a number that the English does not have, nor
// speak of a code, a password or payment details when the English does not. Refusing the words themselves,
// not only a request for them, needs no grammar of twelve languages.

export type MailTranslationProblem = 'mail.address' | 'mail.secret';

const SLOT = /\{\w+\}/gu;

/** The first digit of every script whose readers may write numbers in it. */
const ZEROS = [0x0660, 0x06f0, 0x0966];
const asciiDigit = (digit: string): string => {
  const code = digit.codePointAt(0)!;
  const zero = ZEROS.find((first) => code >= first && code < first + 10);
  return zero === undefined ? (/[0-9]/u.test(digit) ? digit : '0') : String(code - zero);
};

/** One way to write everything: no accents, no invisible signs, plain digits, one Arabic kaf and yeh. */
const folded = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\p{Cf}]/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('\u0643', '\u06a9')
    .replace(/[\u064a\u0649]/gu, '\u06cc')
    .replace(/\p{Nd}/gu, asciiDigit)
    .replace(/\s+/gu, ' ');

const TLD =
  'com|net|org|au|io|xyz|biz|info|shop|store|app|site|online|link|click|me|co|ru|cn|ir|de';
/**
 * A link, a web or email address, or a message service. A full stop is followed by a space in every
 * language that has one, so a letter right after it is an address; after an ideographic one only a known ending is.
 */
const ADDRESS = new RegExp(
  [
    '[^\\s]*:\\/\\/[^\\s]*',
    'www\\.[^\\s]*',
    '[^\\s]*@[^\\s]*',
    '[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*\\.\\p{L}{2,}',
    `[\\p{L}\\p{N}-]+\\s?[\u3002\u00b7\u30fb\u2024]\\s?(?:${TLD})(?!\\p{L})`,
    `[\\p{L}\\p{N}-]+(?:\\s[.]\\s?|[([{]\\s?[.]\\s?[)\\]}]\\s?)(?:${TLD})(?!\\p{L})`,
    `(?:[([{]\\s?|\\s)dot(?:\\s?[)\\]}]|\\s)\\s?(?:${TLD})(?!\\p{L})`,
    '[([{]\\s?(?:at|dot)\\s?[)\\]}]',
    '\\d{1,3}(?:\\.\\d{1,3}){3}',
    '(?<!\\p{L})(?:whats\\s?app|telegram|we\\s?chat|messenger|viber|t\\.me)(?!\\p{L})',
    '\u0648\u0627\u062a\u0633\u200c?\u0627\u067e|\u0648\u0627\u062a\u0633\u0627\u0628|\u062a\u0644\u06af\u0631\u0627\u0645|\u5fae\u4fe1|\u0442\u0435\u043b\u0435\u0433\u0440\u0430\u043c|\u0432\u0430\u0442\u0441\u0430\u043f',
  ].join('|'),
  'gu',
);
/** Before the letters are made small: a sentence starts with a capital, a cut web address does not. */
const CUT_ADDRESS =
  /[\p{L}\p{N}]\.\s+(?:com|net|org|xyz|biz|shop|store|app|site|online|link|click)\b/u;
/** Six digits or more, whatever stands between them: a phone, card or account number. */
const LONG_NUMBER = /\d(?:[^\p{L}\p{N}]{0,8}\d){5,}/gu;
const LONG_NUMBER_IN_WORDS =
  /[\u3007\u96f6\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d]{6,}/u;
const TIME_RANGE = /\b(?:[01]?\d|2[0-3]):[0-5]\d\s?[-\u2013]\s?(?:[01]?\d|2[0-3]):[0-5]\d\b/gu;

function bringsAddress(english: string, text: string): boolean {
  const own = folded(english.replace(SLOT, 'x'));
  const words = folded(text.replace(SLOT, 'x'));
  if ((words.match(ADDRESS) ?? []).some((found) => !own.includes(found))) return true;
  const plain = text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(SLOT, 'x');
  if (CUT_ADDRESS.test(plain) || LONG_NUMBER_IN_WORDS.test(words)) return true;
  const digitsOf = (value: string) =>
    (value.replace(TIME_RANGE, 'x').match(LONG_NUMBER) ?? []).map((run) => run.replace(/\D/gu, ''));
  const known = digitsOf(own);
  return digitsOf(words).some((run) => !known.includes(run));
}

/** What nobody has to name in a mail unless the English does. */
type SecretKind = 'password' | 'code' | 'payment';

/** How the English names each; a coupon or a postcode may be a "code" in another language. */
const NAMED_IN_ENGLISH: Readonly<Record<SecretKind, RegExp>> = {
  password: /\bpass\s?(?:word|code|phrase)s?\b|\bcredentials\b|\b(?:log|sign)[\s-]?in details\b/iu,
  code: /\b(?:bar|post|qr\s)?codes?\b|\bpins?\b|\botp\b|\bcoupons?\b|\bvouchers?\b/iu,
  payment: /\b(?:cards?|banks?|account numbers?|cvv|cvc|payment details)\b/iu,
};
const ENGLISH_SECRET =
  /\bpass\s?(?:word|code|phrase)s?\b|\bcredentials\b|\b(?:log|sign)[\s-]?in details\b|\bcodes?\b|\bpins?\b|\botp\b|\bcard (?:number|details)\b|\baccount number\b|\bbank (?:account|details)\b|\bcvv\b/iu;

interface SecretWords {
  /** Any of these named by the English allows the words. */
  readonly kinds: readonly SecretKind[];
  readonly words: string;
}
const words = (kinds: SecretKind | readonly SecretKind[], list: string): SecretWords => ({
  kinds: typeof kinds === 'string' ? [kinds] : kinds,
  words: list,
});

/** English words that every language borrows. */
const BORROWED: readonly SecretWords[] = [
  words('password', 'pass ?words?|pass ?codes?|passwd|credentials'),
  words('code', 'codes?|otp|pins?|pin-?codes?|sms-?codes?'),
  words(
    'payment',
    'cvv2?|cvc2?|iban|bsb|pay ?id|bitcoins?|crypto\\S*|(?:credit |debit )?card (?:number|details)|bank (?:account|details)|gift cards?',
  ),
];

/** By language code. Written without accents, as {@link folded} leaves a text; `\S*` takes the endings. */
const SECRET_WORDS: Readonly<Record<string, readonly SecretWords[]>> = {
  fa: [
    words('password', 'گذرواژه\\S*|پسورد\\S*|کلمه ?(?:ی )?عبور'),
    words(['password', 'code'], 'رمز\\S*'),
    words('code', 'کد(?:ها\\S*|ی|تان|تون|ش|شان|م|مان)?|پین'),
    words('payment', 'شماره ?(?:ی )?(?:کارت|حساب)\\S*|(?:کارت|حساب)\\S* ?بانکی\\S*|شماره ?شبا|شبا'),
  ],
  ar: [
    words('password', '(?:[وفبلک]{0,2}(?:ال|لل)?)کلم(?:ة|ه|ات) (?:ال)?(?:مرور|سر)|باسورد'),
    words(
      ['password', 'code'],
      '(?:[وفبلک]{0,2}(?:ال|لل)?)(?:رمز|رموز)\\S*|\\S*رقم\\S* (?:ال)?سری',
    ),
    words('code', '(?:[وفبلک]{0,2}(?:ال|لل)?)(?:کود|اکواد)\\S*'),
    words(
      'payment',
      '\\S*رقم (?:ال)?(?:بطاق|حساب)\\S*|\\S*حساب\\S* (?:ال)?(?:بنکی|مصرفی)\\S*|\\S*بطاق\\S* (?:ال)?(?:بنکی|مصرفی|ائتمان)\\S*',
    ),
  ],
  zh: [
    words('password', '密码|密碼|口令'),
    words(
      'code',
      '验证码|驗證碼|校验码|动态码|動態碼|代码|代碼|优惠码|優惠碼|取货码|取貨碼|提货码|提貨碼|激活码|识别码',
    ),
    words(
      'payment',
      '卡号|卡號|银行卡|銀行卡|信用卡|银行[账帐][户号]|銀行[賬帳][戶號]|账号密|安全码|安全碼',
    ),
  ],
  hi: [
    words('password', 'पासवर्ड|कूटशब्द'),
    words('code', 'कोड|पिन|ओटीपी'),
    words(
      'payment',
      'कार्ड (?:नंबर|नम्बर|संख्या)|बैंक (?:खात|अकाउंट)\\S*|खात\\S* (?:नंबर|नम्बर|संख्या)',
    ),
  ],
  ru: [
    words('password', 'парол\\S*'),
    words(
      'code',
      'код(?:а|у|ом|е|ы|ов|ам|ами|ах)?|пин(?:-?код\\S*)?|промокод\\S*|смс-?код\\S*|штрихкод\\S*',
    ),
    words(
      'payment',
      'номер\\S* (?:\\S+ ){0,2}(?:карт|счет)\\S*|(?:банковск|кредитн)\\S* (?:карт|счет)\\S*|реквизит\\S*',
    ),
  ],
  it: [
    words('password', "parola d['’]ordine|parola chiave|credenziali"),
    words('code', 'codic[ei]\\S*'),
    words(
      'payment',
      "numer\\S* (?:dell[ao] |dell['’]|di |del )?(?:tua |tuo )?(?:carta|conto)|cont[oi] (?:bancari|corrent)\\S*|cart[ae] di credito|coordinate bancarie",
    ),
  ],
  fil: [
    words('code', 'kodigo\\S*'),
    words(
      'payment',
      'numero ng (?:iyong )?(?:card|account|tarheta)|account number|(?:bank|bangko) account',
    ),
  ],
  ms: [
    words('password', 'kata ?laluan\\S*|kata ?sandi\\S*'),
    words('code', 'kod(?:nya|mu)?'),
    words('payment', 'nombor (?:kad|akaun)\\S*|akaun bank|kad (?:bank|kredit|debit)'),
  ],
  de: [
    words('password', 'passwort\\S*|passworter\\S*|kennwort\\S*|zugangsdaten|anmeldedaten'),
    words('code', '\\S*codes?|geheimzahl\\S*|tan|geheimnummer'),
    words(
      'payment',
      '\\S*kartennummer\\S*|\\S*kartendaten|kontonummer\\S*|bankverbindung\\S*|bankkont\\S*|bankdaten|kreditkarte\\S*|prufziffer\\S*',
    ),
  ],
  el: [
    words('password', 'συνθηματικ\\S*'),
    words(['password', 'code'], 'κωδικ\\S*'),
    words(
      'payment',
      'αριθμ\\S* (?:\\S+ ){0,2}(?:καρτ|λογαριασμ)\\S*|τραπεζικ\\S* λογαριασμ\\S*|πιστωτικ\\S* καρτ\\S*',
    ),
  ],
  ko: [
    words('password', '비밀 ?번호|패스워드|암호'),
    words('code', '코드|인증 ?번호|핀 ?번호'),
    words('payment', '카드 ?번호|계좌|신용 ?카드'),
  ],
  ja: [
    words('password', 'パスワード'),
    words(['password', 'code'], '暗証番号'),
    words('code', 'コード|認証番号'),
    words('payment', 'カード番号|口座|クレジットカード|セキュリティコード'),
  ],
};
/** No space between words: a word of the list is one wherever it stands. */
const UNSPACED: readonly string[] = ['zh', 'ja', 'ko'];

interface SecretMatcher {
  readonly kinds: readonly SecretKind[];
  readonly pattern: RegExp;
}
const wholeWord = (list: string): string =>
  `(?<![\\p{L}\\p{M}\\p{N}])(?:${list})(?![\\p{L}\\p{M}\\p{N}])`;
const matchersOf = (language: string, own: readonly SecretWords[]): readonly SecretMatcher[] => [
  ...BORROWED.map(({ kinds, words: list }) => ({
    kinds,
    // "PIN码": beside a letter of another script a borrowed word is still a word.
    pattern: new RegExp(`(?<![a-z0-9])(?:${list})(?![a-z0-9])`, 'u'),
  })),
  ...own.map(({ kinds, words: list }) => ({
    kinds,
    pattern: new RegExp(UNSPACED.includes(language) ? list : wholeWord(list), 'u'),
  })),
];
const MATCHERS = new Map(
  Object.entries(SECRET_WORDS).map(([language, own]) => [language, matchersOf(language, own)]),
);

/** The languages with a list of their own; a published language must have one. */
export const MAIL_RULE_LANGUAGES: readonly string[] = Object.keys(SECRET_WORDS);

function bringsSecret(language: string, english: string, text: string): boolean {
  const own = english.replace(SLOT, ' ');
  const plain = folded(text.replace(SLOT, ' '));
  // "c o d e" and "c.o.d.e" are read as the word.
  const joined = plain.replace(APART, (letters) => letters.replace(/[\s._*-]/gu, ''));
  // A language without a list is read with every list: refused too often, never too seldom.
  const matchers = MATCHERS.get(language) ?? [...MATCHERS.values()].flat();
  return matchers.some(
    ({ kinds, pattern }) =>
      !kinds.some((kind) => NAMED_IN_ENGLISH[kind].test(own)) &&
      (pattern.test(plain) || pattern.test(joined)),
  );
}

/** What is wrong with the translation of one text of a mail; empty when it may be kept. */
export function mailTranslationProblems(
  language: string,
  english: string,
  text: string,
): readonly MailTranslationProblem[] {
  return [
    ...(bringsAddress(english, text) ? (['mail.address'] as const) : []),
    ...(bringsSecret(language, english, text) ? (['mail.secret'] as const) : []),
  ];
}

/** The longest ids first: one mail's id may be the start of another's. */
const MAIL_IDS = (Object.keys(MAILS) as RegisteredMailId[]).sort((a, b) => b.length - a.length);
/** A paragraph that an admin added (`edited-text.ts`). */
const ADDED = /^added-\d$/u;

/**
 * Whether a second person approves the translation with a two-step code: every text of a security mail, every
 * sentence that nobody may edit (safety, the same in several mails, a promise) and every wording that the
 * platform builds a value from, and any text whose English names a code, a password or payment details. A
 * key that is not known to be a harmless part of a mail is protected too.
 */
export function isProtectedMailText(key: string, english: string): boolean {
  if (ENGLISH_SECRET.test(english.replace(SLOT, ' '))) return true;
  const id = MAIL_IDS.find((mail) => key.startsWith(`${mail}.`));
  if (id === undefined) return true;
  const mail = mailDefinition(id);
  if (mail.topic === 'security' || mail.texts === null) return true;
  const rest = key.slice(id.length + 1).split('.');
  const name = rest.at(-1)!;
  if (
    rest.length > 2 ||
    (rest.length === 2 && mail.states?.some(({ id: state }) => state === rest[0]) !== true)
  ) {
    return true;
  }
  if (ADDED.test(name)) return false;
  const part: MailPart | undefined = mail.texts.parts.find((each) => each.id === name);
  return part === undefined || (part.lock !== null && part.lock !== 'data');
}
