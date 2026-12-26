import { APART } from './content-rules';
import type { MailPart } from './mail-parts';
import { mailDefinition, MAILS, type RegisteredMailId } from './mail-registry';

// What the translation of a mail's text may say, and which ones two people stand behind (email texts plan
// PR 1.3). Pure. The English was checked by `content-rules.ts` or comes from the code, so a translation is
// held against it: it may not bring a link, an address or a number that the English does not have, nor
// speak of a code, a password or payment details when the English does not. Refusing the words themselves,
// not only a request for them, needs no grammar of twelve languages.

export type MailTranslationProblem = 'mail.address' | 'mail.secret' | 'text.too-long';

/** An English part has at most 600 characters. The words of a longer text are not looked at. */
export const MAX_MAIL_TRANSLATION = 2000;

const SLOT = /\{\w+\}/gu;

/** The first digit of every script whose readers may write numbers in it. */
const ZEROS = [0x0660, 0x06f0, 0x0966];
const asciiDigit = (digit: string): string => {
  const code = digit.codePointAt(0)!;
  const zero = ZEROS.find((first) => code >= first && code < first + 10);
  return zero === undefined ? (/[0-9]/u.test(digit) ? digit : '0') : String(code - zero);
};

/** One way to write everything: no accents, no invisible or stretching signs, plain digits, one Arabic kaf and yeh. */
const folded = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\p{Cf}]|\u0640/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('\u00df', 'ss')
    .replaceAll('\u0643', '\u06a9')
    .replace(/[\u064a\u0649]/gu, '\u06cc')
    .replace(/\p{Nd}/gu, asciiDigit)
    .replace(/\s+/gu, ' ');

const TLD =
  'com|net|org|au|io|xyz|biz|info|shop|store|app|site|online|link|click|me|co|ru|cn|ir|de|top|cc|vip';
/** "dot" in the languages of the platform, and the endings that are no word after it. */
const DOT =
  'dot|punkt|punto|\u0442\u043e\u0447\u043a\u0430|\u03c4\u03b5\u03bb\u03b5\u03b9\u03b1|\u0646\u0642\u0637[\u0647\u0629]|\u70b9|\u9ede|\u30c9\u30c3\u30c8|\ub2f7|\u0921\u0949\u091f|titik|tuldok';
const TLD_IN_WORDS = 'com|net|org|au|io|xyz|biz|top|cc|vip|ru|cn|ir';
const LABEL = '[\\p{L}\\p{M}\\p{N}-]';
/**
 * A link, a web or email address, or a message service. A full stop is followed by a space in every
 * language that has one, so a letter right after it is an address. After an ideographic one any Latin
 * ending of a Latin name is, and else a known one. Every open run starts where the word does, which keeps
 * the search linear.
 */
const ADDRESS = new RegExp(
  [
    '(?<!\\S)\\S*(?::\\/\\/|@)\\S*',
    'www\\.\\S*',
    `(?<!${LABEL})${LABEL}+(?:\\.${LABEL}+)*\\.\\p{L}[\\p{L}\\p{M}]+`,
    `[\\p{L}\\p{M}\\p{N}]\\s?[\u3002\u00b7\u30fb\u2024]\\s?(?:${TLD})(?!\\p{L})`,
    '[a-z0-9]\\s?[\u3002\u2024]\\s?(?!mondapac)[a-z]{2,}(?!\\p{L})',
    `[\\p{L}\\p{M}\\p{N}](?:\\s[.]\\s?|[([{]\\s?[.]\\s?[)\\]}]\\s?)(?:[a-z]{2,})(?!\\p{L})`,
    `(?<![\\p{L}\\p{M}])(?:${DOT})[)\\]}]?\\s?(?:${TLD_IN_WORDS})(?!\\p{L})`,
    // "evil点com": without spaces the word stands against the name.
    `(?<=[a-z0-9]\\s?)(?:${DOT})\\s?(?:${TLD_IN_WORDS})(?!\\p{L})`,
    `(?<!\\p{L})dot[)\\]}]?\\s?(?:${TLD})(?!\\p{L})`,
    '[([{]\\s?(?:at|dot)\\s?[)\\]}]',
    '\\d{1,3}(?:\\.\\d{1,3}){3}',
    '(?<![a-z])(?:whats\\s?app|telegram|we\\s?chat|messenger|viber|t\\.me)(?![a-z])',
    '\u0648\u0627\u062a\u0633 ?\u0627[\u067e\u0628]|\u062a\u0644[\u06cc]?[\u06af\u063a\u062c]\u0631\u0627\u0645|\u5fae\u4fe1|\u0442\u0435\u043b\u0435\u0433\u0440\u0430\u043c|\u0432\u0430\u0442\u0441\u0430\u043f',
    '\uce74\uce74\uc624 ?\ud1a1|\uce74\ud1a1|\ud154\ub808\uadf8\ub7a8|\uc653\uce20\uc571|\u0935\u094d\u0939\u093e\u091f\u094d\u0938 ?(?:\u090f\u092a|\u0910\u092a|\u0905\u092a)|\u091f\u0947\u0932\u0940\u0917\u094d\u0930\u093e\u092e',
  ].join('|'),
  'gu',
);
/** Names of message services that are words in the languages written with Latin letters. */
const SERVICE_NAMES = /(?<![a-z0-9])(?:line|signal|qq)(?![a-z0-9])/gu;
const LATIN_LANGUAGES: readonly string[] = ['it', 'fil', 'ms', 'de'];
/** Abbreviations written without a space after the full stop. */
const ABBREVIATIONS: readonly string[] = ['\u03ba.\u03bb\u03c0', '\u03ba.\u03c4.\u03bb', 'p.es'];
/** Before the letters are made small: a sentence starts with a capital, a cut web address does not. */
const CUT_ADDRESS =
  /[\p{L}\p{N}]\.\s+(?:[Cc]om|net|org|xyz|biz|shop|store|app|site|online|link|click|top|cc|vip|info)(?![\p{L}'\u2019])/u;
/** Six digits or more, whatever stands between them: a phone, card or account number. */
const LONG_NUMBER = /\d(?:[^\p{L}\p{N}]{0,8}\d){5,}/gu;
/** Groups of a number joined by the Persian and Arabic "and"; the hours of a day have two digits. */
const JOINED_GROUPS = /(?<=\d{3})\s?\u0648\s?(?=\d{3})/gu;
const LONG_NUMBER_IN_WORDS =
  /[\u3007\u96f6\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5e7a](?:[^\p{L}\p{N}]{0,4}[\u3007\u96f6\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5e7a]){5,}|[\uacf5\uc601\uc77c\uc774\uc0bc\uc0ac\uc624\uc721\uce60\ud314\uad6c](?:[^\p{L}\p{N}]{0,4}[\uacf5\uc601\uc77c\uc774\uc0bc\uc0ac\uc624\uc721\uce60\ud314\uad6c]){6,}/u;
const TIME_RANGE = /\b(?:[01]?\d|2[0-3]):[0-5]\d\s?[-\u2013]\s?(?:[01]?\d|2[0-3]):[0-5]\d\b/gu;
/** "9.00\u201317.00", where the English has hours. */
const DOTTED_RANGE = /\b(?:[01]?\d|2[0-3])\.[0-5]\d\s?[-\u2013]\s?(?:[01]?\d|2[0-3])\.[0-5]\d\b/gu;
/** "26.12.2026", where the English has that year. */
const WHOLE_DATE =
  /\b(?:(?:0?[1-9]|[12]\d|3[01])[./-]\s?(?:0?[1-9]|1[0-2])[./-]\s?(20\d\d)|(20\d\d)[./-](?:0?[1-9]|1[0-2])[./-](?:0?[1-9]|[12]\d|3[01]))\b/gu;

/** What a text has of a pattern, without the signs around it. */
const foundIn = (text: string, pattern: RegExp): readonly string[] =>
  (text.match(pattern) ?? []).map((found) =>
    found.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{M}\p{N}]+$/u, ''),
  );

function bringsAddress(language: string, english: string, text: string): boolean {
  const own = folded(english.replace(SLOT, 'x'));
  const words = folded(text.replace(SLOT, 'x'));
  const patterns = LATIN_LANGUAGES.includes(language) ? [ADDRESS] : [ADDRESS, SERVICE_NAMES];
  for (const pattern of patterns) {
    const known = [...foundIn(own, pattern), ...ABBREVIATIONS];
    if (foundIn(words, pattern).some((found) => !known.includes(found))) return true;
  }
  const plain = text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(SLOT, 'x');
  if (CUT_ADDRESS.test(plain) || LONG_NUMBER_IN_WORDS.test(words)) return true;
  const hasHours = /\d:\d\d/u.test(own);
  const digitsOf = (value: string) =>
    (
      value
        .replace(TIME_RANGE, 'x')
        .replace(DOTTED_RANGE, (range) => (hasHours ? 'x' : range))
        .replace(WHOLE_DATE, (date, one?: string, other?: string) =>
          new RegExp(`\\b${one ?? other}\\b`, 'u').test(own) ? ' ' : date,
        )
        .replace(JOINED_GROUPS, '')
        .match(LONG_NUMBER) ?? []
    ).map((run) => run.replace(/\D/gu, ''));
  const known = digitsOf(own);
  return digitsOf(words).some((run) => !known.includes(run));
}

/** What nobody has to name in a mail unless the English does. */
type SecretKind = 'password' | 'code' | 'payment' | 'bank' | 'card';

/**
 * How the English names each. The word "card" allows only the word itself, never its number. A coupon allows only
 * the code of a coupon ({@link COUPON_CODES}).
 */
const NAMED_IN_ENGLISH: Readonly<Record<SecretKind, RegExp>> = {
  password: /\bpass\s?(?:word|code|phrase)s?\b|\bcredentials\b|\b(?:log|sign)[\s-]?in details\b/iu,
  code: /\b(?:bar|post)?codes?\b|\bpins?\b|\botp\b/iu,
  payment: /\bcard (?:numbers?|details)\b|\baccount numbers?\b|\bcv[vc]\b|\bpayment details\b/iu,
  bank: /\bbanks?\b/iu,
  card: /\bcards?\b/iu,
};
/** An English text that names one of these is protected: whatever allows a secret's words needs two people. */
const PROTECTING: readonly SecretKind[] = ['password', 'code', 'payment', 'bank'];

/** The code of a coupon in the languages of the platform, where the English speaks of a coupon. */
const COUPON = /\b(?:coupons?|vouchers?)\b/iu;
const COUPON_CODES = new RegExp(
  [
    '(?:gutschein|rabatt|coupon|promo|discount|voucher)[ -]?codes?',
    'کد (?:تخفیف|کوپن)',
    '(?:ال)?(?:رمز|کود) (?:ال)?(?:قسیمة|خصم|کوبون)',
    '优惠码|優惠碼|折扣码|折扣碼|优惠券代码',
    '(?:कूपन|छूट) कोड',
    'промокод[а-я]*|код[а-я]* (?:купон|скидк)[а-я]*',
    'codic[ei] (?:del )?(?:sconto|coupon|promozionale|buono)',
    'κωδικ[α-ω]* (?:του )?(?:κουπον|εκπτωσ)[α-ω]*|εκπτωτικ[α-ω]* κωδικ[α-ω]*',
    '(?:쿠폰|할인) ?코드',
    '(?:クーポン|割引)コード',
    'kod (?:kupon|diskaun)|kodigo ng (?:kupon|diskwento)',
  ].join('|'),
  'gu',
);
/** A code that came by text message is neither. */
const TEXT_MESSAGE = /sms|смс|پیامک|رسالة نصیة|短信|簡訊|문자|एसएमएस/u;
/** The number of an order is a "code" in some languages, where the English says "order number". */
const ORDER_NUMBER = /\b(?:order|tracking|reference) numbers?\b/iu;
const ORDER_CODES =
  /κωδικ[α-ω]* (?:της )?(?:παραγγελι|αποστολ|παρακολουθησ)[α-ω]*|codic[ei] (?:dell['\u2019]|di )?(?:ordine|spedizione|tracciamento|tracking)|کد (?:رهگیری|پیگیری|سفارش)|(?:ال)?رمز (?:ال)?(?:طلب|تتبع)|(?:ऑर्डर|ट्रैकिंग) कोड|код[а-я]* (?:заказа|отслеживания)/gu;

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
  words('password', 'pass ?words?|pass ?wort|pass ?codes?|passwd|credentials'),
  words('code', 'codes?|otp|pins?|pin-?codes?|sms-?codes?'),
  words(
    'payment',
    'cvv2?|cvc2?|iban|bsb|pay ?id|bitcoins?|crypto\\S*|(?:credit |debit )?card (?:number|details)|bank details|gift cards?',
  ),
  words('bank', 'bank account'),
];

/** By language code. Written without accents, as {@link folded} leaves a text; `\S*` takes the endings. */
const SECRET_WORDS: Readonly<Record<string, readonly SecretWords[]>> = {
  fa: [
    words('password', 'گذر ?واژه\\S*|پسورد\\S*|کلمه ?(?:ی )?عبور'),
    words(['password', 'code'], 'رمز\\S*'),
    words('code', 'کد(?:ها\\S*|ی|تان|تون|ش|شان|م|مان)?|پین'),
    words(
      'payment',
      'شماره ?(?:ی )?(?:کارت|حساب)\\S*|(?:اطلاعات|مشخصات) (?:\\S+ )?کارت\\S*|شماره ?شبا|شبا',
    ),
    words('bank', 'حساب\\S* ?بانکی\\S*'),
    words('card', 'کارت\\S* ?بانکی\\S*'),
  ],
  ar: [
    words(
      'password',
      '(?:[وفبلک]{0,2}(?:ال|لل)?)کلم(?:ة|ه|ات|ت\\S*) (?:ال)?(?:مرور|سر)\\S*|باسورد',
    ),
    words(
      ['password', 'code'],
      '(?:[وفبلک]{0,2}(?:ال|لل)?)(?:رمز|رموز)(?! (?:شکر|تقدیر|امتنان))\\S*|\\S*رقم\\S* (?:ال)?سری',
    ),
    words('code', '(?:[وفبلک]{0,2}(?:ال|لل)?)(?:کود|اکواد)\\S*'),
    words(
      'payment',
      '\\S*رقم (?:ال)?(?:بطاق|حساب)\\S*|\\S*(?:بیانات|معلومات|تفاصیل) (?:ال)?بطاق\\S*',
    ),
    words('bank', '\\S*حساب\\S* (?:ال)?(?:بنکی|مصرفی)\\S*'),
    words('card', '\\S*بطاق\\S* (?:ال)?(?:بنکی|مصرفی|ائتمان)\\S*'),
  ],
  zh: [
    words('password', '密码|密碼|口令'),
    words(
      'code',
      '验证码|驗證碼|校验码|校驗碼|确认码|確認碼|认证码|認證碼|短信码|簡訊碼|动态码|動態碼|代码|代碼|优惠码|優惠碼|取货码|取貨碼|提货码|提貨碼|激活码|识别码',
    ),
    words('payment', '卡号|卡號|卡片?(?:信息|資料|资料)|安全码|安全碼'),
    words('bank', '银行[账帐][户号]|銀行[賬帳][戶號]'),
    words('card', '银行卡|銀行卡|信用卡'),
  ],
  hi: [
    words('password', 'पासवर्ड|कूटशब्द'),
    words('code', '(?:पिन ?)?कोड|पिन|ओ ?टी ?पी'),
    words(
      'payment',
      'कार्ड (?:का |की |के )?(?:नंबर|नम्बर|संख्या|विवरण|जानकारी)|खात\\S* (?:का |की )?(?:नंबर|नम्बर|संख्या)',
    ),
    words('bank', 'बैंक (?:खात|अकाउंट)\\S*'),
  ],
  ru: [
    words('password', 'парол\\S*|кодов\\S* слов\\S*'),
    words(
      'code',
      'код(?:а|у|ом|е|ы|ов|ам|ами|ах)?|пин(?:-?код\\S*)?|промокод\\S*|смс-?код\\S*|штрихкод\\S*',
    ),
    words(
      'payment',
      'номер\\S* (?:\\S+ ){0,2}(?:карт|счет)\\S*|данн\\S* (?:\\S+ ){0,2}карт\\S*|реквизит\\S*',
    ),
    words('bank', 'банковск\\S* счет\\S*'),
    words('card', '(?:банковск|кредитн)\\S* карт\\S*'),
  ],
  it: [
    words('password', "parola (?:d['’]ordine|d['’]accesso|di accesso|chiave|segreta)|credenziali"),
    words('code', 'codic[ei]\\S*'),
    words(
      'payment',
      "numer\\S* (?:dell[ao] |dell['’]|di |del )?(?:tua |tuo )?(?:carta|conto)|dat[io] (?:dell[ae] |di )?(?:tu[ae] )?cart[ae]|coordinate bancarie",
    ),
    words('bank', 'cont[oi] (?:bancari|corrent)\\S*'),
    words('card', 'cart[ae] di credito'),
  ],
  fil: [
    words('code', 'kodigo\\S*'),
    words(
      'payment',
      '(?:numero|detalye|impormasyon) ng (?:iyong )?(?:card|account|tarheta|bangko|bank)|account number',
    ),
    words('bank', 'bangko account'),
  ],
  ms: [
    words('password', 'kata ?laluan\\S*|kata ?sandi\\S*'),
    words('code', 'kod(?:nya|mu)?'),
    words('payment', 'nombor (?:kad|akaun)\\S*|(?:butiran|maklumat) (?:kad|bank|akaun bank)\\S*'),
    words('bank', 'akaun bank'),
    words('card', 'kad (?:bank|kredit|debit)'),
  ],
  de: [
    words('password', 'passwort\\S*|passworter\\S*|kenn ?wort\\S*|zugangsdaten|anmeldedaten'),
    words('code', '\\S*codes?|geheimzahl\\S*|tan|geheimnummer'),
    words(
      'payment',
      '\\S*kartennummer\\S*|\\S*kartendaten|kontonummer\\S*|(?:nummer\\S*|daten) (?:\\S+ ){0,2}(?:(?:kredit|bank|zahlungs)?karte|(?:bank)?kontos?)|bankverbindung\\S*|bankdaten|prufziffer\\S*',
    ),
    words('bank', 'bankkont\\S*'),
    words('card', 'kreditkarten?'),
  ],
  el: [
    words('password', 'συνθηματικ\\S*'),
    words(['password', 'code'], 'κωδικ\\S*'),
    words(
      'payment',
      'αριθμ\\S* (?:\\S+ ){0,2}(?:καρτ|λογαριασμ)\\S*|στοιχει\\S* (?:\\S+ ){0,2}(?:καρτ|τραπεζ)\\S*',
    ),
    words('bank', 'τραπεζικ\\S* λογαριασμ\\S*'),
    words('card', 'πιστωτικ\\S* καρτ\\S*'),
  ],
  ko: [
    words('password', '비밀 ?번호|비번|패스워드|암호'),
    words('code', '(?<!레)코드|(?:인증|확인|승인|핀) ?번호'),
    words('payment', '카드 ?(?:번호|정보)|계좌 ?번호'),
    words('bank', '계좌'),
    words('card', '신용 ?카드'),
  ],
  ja: [
    words('password', 'パスワード'),
    words(['password', 'code'], '暗証番号'),
    words('code', '(?<!レ)コード|(?:認証|確認)番号'),
    words('payment', 'カード(?:番号|情報)|口座番号|セキュリティコード'),
    words('bank', '口座'),
    words('card', 'クレジットカード'),
  ],
};
/** No space between words: a word of the list is one wherever it stands. */
const UNSPACED: readonly string[] = ['zh', 'ja', 'ko'];

interface SecretMatcher {
  readonly kinds: readonly SecretKind[];
  readonly pattern: RegExp;
}
/** `\\S` in a list is a sign of a word. With punctuation in it every sign would be a new start: seconds, not ms. */
const inWords = (list: string): string => list.replaceAll('\\S', '[\\p{L}\\p{M}\\p{N}]');
const wholeWord = (list: string): string =>
  `(?<![\\p{L}\\p{M}\\p{N}])(?:${inWords(list)})(?![\\p{L}\\p{M}\\p{N}])`;
const matchersOf = (language: string, own: readonly SecretWords[]): readonly SecretMatcher[] => [
  ...BORROWED.map(({ kinds, words: list }) => ({
    kinds,
    // "PIN码": beside a letter of another script a borrowed word is still a word.
    pattern: new RegExp(`(?<![a-z0-9])(?:${inWords(list)})(?![a-z0-9])`, 'u'),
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

/** The digits that stand for a letter ("Passw0rt"), by the script of the letter beside them. */
const DIGIT_LETTERS: readonly {
  readonly script: RegExp;
  readonly letters: Readonly<Record<string, string>>;
}[] = [
  { script: /\p{Script=Latin}/u, letters: { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' } },
  { script: /\p{Script=Cyrillic}/u, letters: { 0: 'о', 3: 'е', 4: 'а' } },
  { script: /\p{Script=Greek}/u, letters: { 0: 'ο', 3: 'ε', 4: 'α' } },
];
const withoutDigitLetters = (text: string): string =>
  text.replace(/(?<=(\p{L}))\d|\d(?=(\p{L}))/gu, (digit, before?: string, after?: string) => {
    const beside = before ?? after!;
    return DIGIT_LETTERS.find(({ script }) => script.test(beside))?.letters[digit] ?? digit;
  });

/** Scripts and phonetic letters that no language of the platform writes, and that look like Latin ones. */
const LOOKALIKES =
  /[\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}\p{Script=Georgian}\p{Script=Lisu}\u0250-\u02af\u1d00-\u1dbf]/u;
/** Letters that look like those of the language and are not: "Pаsswort" with a Cyrillic а. */
function mixesScripts(language: string, text: string): boolean {
  const foreign = [
    ...(language === 'ru' ? [] : [/\p{Script=Cyrillic}/u]),
    ...(language === 'el' ? [] : [/\p{Script=Greek}/u]),
  ];
  if (LOOKALIKES.test(text)) return true;
  // A language without a list: only a word that mixes them.
  if (MATCHERS.has(language) && foreign.some((script) => script.test(text))) return true;
  return (text.match(/[\p{L}\p{M}]+/gu) ?? []).some(
    (word) => DIGIT_LETTERS.filter(({ script }) => script.test(word)).length > 1,
  );
}

/** The ways a text can be read: as written, and with its disguises taken off. */
function readingsOf(language: string, text: string): readonly string[] {
  // "c o d e" and "c.o.d.e" are read as the word, and so are "pass-word" and "Passw0rt".
  const joined = withoutDigitLetters(
    text.replace(APART, (letters) => letters.replace(/[\s.,/_*-]/gu, '')),
  );
  return [
    text,
    joined,
    joined.replace(/(?<=\p{L})[\p{Pd}_.*'\u2019\u00b7\u30fb/]+(?=\p{L})/gu, ''),
    // "Nummer (Ihrer) Karte"
    text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' '),
    ...(UNSPACED.includes(language) ? [text.replace(/\s/gu, '')] : []),
  ];
}

/** Micro and ohm, where they are not in the place of a letter. */
const SIGNS_OF_UNITS = /(?<![\p{L}\p{M}])\u00b5|(?<![\p{L}\p{M}])\u2126(?![\p{L}\p{M}])/gu;

function bringsSecret(language: string, english: string, text: string): boolean {
  const own = english.replace(SLOT, ' ');
  // A sign of a unit is no Greek word.
  let plain = folded(text.replace(SLOT, ' ').replace(SIGNS_OF_UNITS, ' '));
  if (mixesScripts(language, plain)) return true;
  if (!TEXT_MESSAGE.test(plain)) {
    if (COUPON.test(own)) plain = plain.replace(COUPON_CODES, ' ');
    if (ORDER_NUMBER.test(own)) plain = plain.replace(ORDER_CODES, ' ');
  }
  const readings = readingsOf(language, plain);
  // A language without a list is read with every list: refused too often, never too seldom.
  const matchers = MATCHERS.get(language) ?? [...MATCHERS.values()].flat();
  return matchers.some(
    ({ kinds, pattern }) =>
      !kinds.some((kind) => NAMED_IN_ENGLISH[kind].test(own)) &&
      readings.some((reading) => pattern.test(reading)),
  );
}

/** What is wrong with the translation of one text of a mail; empty when it may be kept. */
export function mailTranslationProblems(
  language: string,
  english: string,
  text: string,
): readonly MailTranslationProblem[] {
  if (text.length > MAX_MAIL_TRANSLATION) return ['text.too-long'];
  return [
    ...(bringsAddress(language, english, text) ? (['mail.address'] as const) : []),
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
  const named = english.replace(SLOT, ' ');
  if (PROTECTING.some((kind) => NAMED_IN_ENGLISH[kind].test(named))) return true;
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
