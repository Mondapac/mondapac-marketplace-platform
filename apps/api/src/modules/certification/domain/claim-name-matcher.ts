/**
 * The bare name of a certification type in a text ("وگن" alone), ADR-0068 decision 5. Claim terms are
 * phrases that people chose, and in some languages the short name alone is not among them, because the
 * passes of `claim-text-matcher` look inside words and a short name stands in many ordinary ones («ناوگان»).
 * So a name is looked for in its own way, by script, as a whole word:
 *
 * - Arabic script: a word, also with the prefixes of Arabic (ال، و، ب، ل ...), also before a half-space;
 * - Devanagari: a word with its vowel signs, which the other passes drop («हल लाएँ» is not «हलाल»);
 * - Hangul: the start of a word, because particles are written on it;
 * - Han and Kana, written without spaces: anywhere, once the ordinary phrases below are taken out;
 * - Cyrillic, Greek and others: a word.
 *
 * A name in Latin letters is left to the claim terms: "Bio" is also a short text about a shop. This only
 * ever adds to what the other passes find.
 */

/** The folds of `claim-text-matcher`, handed in so that the two files do not import each other. */
export interface NameFolds {
  readonly normalise: (text: string) => string;
  readonly compact: (normalised: string) => string;
  readonly tokenise: (normalised: string) => readonly string[];
}

/** One name: per word, the forms it can have. */
type NameWords = readonly ReadonlySet<string>[];

export interface PreparedNames {
  readonly words: readonly NameWords[];
  readonly devanagari: readonly NameWords[];
  /** Read from the start of a word; the words after it are whole. */
  readonly hangul: readonly (readonly string[])[];
  readonly unspaced: readonly string[];
}

const NON_LATIN_LETTER = /(?=\p{L})\P{Script=Latin}/u;

/** Whether the claim check looks for this name on its own; a name in Latin letters is left to the claim terms. */
export const isMatchedName = (name: string): boolean => NON_LATIN_LETTER.test(name);

/** A name in Chinese or Japanese signs. The passes for claim terms read it less widely than the name pass. */
export const isUnspacedName = (name: string): boolean => UNSPACED.test(name);

const ARABIC = /\p{Script=Arabic}/u;
const DEVANAGARI = /\p{Script=Devanagari}/u;
const HANGUL = /\p{Script=Hangul}/u;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

const ARABIC_PREFIXES = [
  'ال',
  'وال',
  'فال',
  'بال',
  'كال',
  'لل',
  'ولل',
  'و',
  'ف',
  'ب',
  'ول',
  'ل',
  'وبال',
];
/** Letters that Arabic does not have: a Persian name takes no Arabic prefix («بوگن‌ویل» is a flower). */
const PERSIAN_LETTER = /[پچژگ]/u;

/** Traditional signs of the names and of the ordinary phrases, as their simplified ones. */
const SIMPLIFIED: Readonly<Record<string, string>> = {
  機: '机',
  純: '纯',
  會: '会',
  員: '员',
  構: '构',
  場: '场',
  關: '关',
  組: '组',
  動: '动',
  淸: '清',
  眞: '真',
  認: '认',
  說: '说',
  講: '讲',
  問: '问',
  實: '实',
  偽: '伪',
  僞: '伪',
  顏: '颜',
  發: '发',
  學: '学',
  種: '种',
};

/**
 * Whole ordinary phrases that hold the two signs of a name by chance ("see the truth clearly", "have an
 * opportunity", "all models", "plain colour"). Checked in, never edited in a panel. A phrase that can also be
 * a claim is not here: «有机油» is organic oil, «有机制作» is made organically, «清真相关» is about the claim.
 */
const HAN_ORDINARY = new RegExp(
  [
    '[看认分辨弄查澄高摸说理讲搞问]清真(?:相(?!关)|伪|假|彩|实|正(?!宗))',
    '[所拥没还只总偶设具共]有机(?:会(?!员|席)|构|型|器|场|票|关(?!东煮)|械|遇|密|房)',
    // Signs that also open the name of a product ("wash", "body", "seed"): ordinary only as written here.
    String.raw`[所拥没还只总偶设具共]有机(?:[洗主能组身制](?!\p{Script=Han})|制作用|种[对対]|能障|组[成件员人]|身[颜材厚]|动[性力车])`,
    '没有机油',
    '有机会(?!员|席)',
    '有机(?:构|型|器|场|票|关(?!东煮)|遇|密|可乘|玻璃|硅|化学|发光|EL)',
    '纯素(?:色(?!拉)|颜(?!料)|雅|描|材(?![料质質]))',
  ].join('|'),
  'giu',
);
/** Where a thought ends: the signs on both sides are never read together («看得清，真好»). */
const CLAUSE_END = /[。，、；：！？,;:!?()（）"“”「」\n\r]+/u;

const IGNORABLE = /[\p{Default_Ignorable_Code_Point}\p{Bidi_Control}\p{Cf}]/gu;
const HALF_SPACE = '\u200c';

const simplified = (text: string): string =>
  [...text.normalize('NFKC')].map((sign) => SIMPLIFIED[sign] ?? sign).join('');

const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Without spaces and signs. Kana keeps its long sign: «ネコシャンプー» (cat shampoo) is not «コーシャ». */
const unspacedKey = (text: string, folds: NameFolds): string =>
  KANA.test(text)
    ? simplified(text).replace(/[^\p{L}\p{N}\p{M}ー]/gu, '')
    : folds.compact(folds.normalise(simplified(text)));

/** Words with their vowel signs; the dot below, which many leave out, is dropped. */
const devanagariWords = (text: string): readonly string[] =>
  text
    .normalize('NFKD')
    .replace(IGNORABLE, '')
    .replace(/\u093c/gu, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length > 0);

/** The names of one type, in every language; the ones in Latin letters are left out. */
export function prepareNames(names: readonly string[], folds: NameFolds): PreparedNames {
  const words: NameWords[] = [];
  const devanagari: NameWords[] = [];
  const hangul: (readonly string[])[] = [];
  const unspaced: string[] = [];
  const wordsOf = (text: string) => folds.tokenise(folds.normalise(text));
  for (const name of names) {
    if (!isMatchedName(name)) continue;
    if (DEVANAGARI.test(name)) {
      devanagari.push(devanagariWords(name).map((word) => new Set([word])));
    } else if (UNSPACED.test(name)) {
      const key = unspacedKey(name, folds);
      // One sign stands in too many words to mean the type.
      if ([...key].length > 1) unspaced.push(key);
    } else if (HANGUL.test(name)) {
      hangul.push(wordsOf(name));
    } else {
      const prefixes = ARABIC.test(name) && !PERSIAN_LETTER.test(name) ? ARABIC_PREFIXES : [];
      // One entry per word of the name as the folds read it: a hyphen or a stroke parts words.
      const forms = wordsOf(name).map(
        (word) => new Set(['', ...prefixes].flatMap((prefix) => wordsOf(prefix + word))),
      );
      words.push(forms);
    }
  }
  const filled = <T extends { readonly length: number }>(list: readonly T[]): readonly T[] =>
    list.filter((entry) => entry.length > 0);
  return {
    words: filled(words),
    devanagari: filled(devanagari),
    hangul: filled(hangul),
    unspaced,
  };
}

const holds = (text: readonly string[], name: NameWords): boolean =>
  text.some((_, at) => name.every((forms, i) => forms.has(text[at + i] ?? '')));

/** One text, read once for the names of every type. */
export function readForNames(text: string, folds: NameFolds): (names: PreparedNames) => boolean {
  const plain = folds.tokenise(folds.normalise(text));
  // «وگن‌ها» is the name and a plural ending; «و‌گن» is the name with a half-space put into it.
  const split = text.includes(HALF_SPACE)
    ? folds.tokenise(folds.normalise(text.replaceAll(HALF_SPACE, ' ')))
    : plain;
  const indic = DEVANAGARI.test(text) ? devanagariWords(text) : [];
  const clauses = UNSPACED.test(text)
    ? simplified(text)
        .replace(IGNORABLE, '')
        .replace(HAN_ORDINARY, '。')
        .split(CLAUSE_END)
        .map((clause) => unspacedKey(clause, folds))
    : [];
  return (names) =>
    names.words.some((name) => holds(plain, name) || holds(split, name)) ||
    names.devanagari.some((name) => holds(indic, name)) ||
    names.hangul.some((name) =>
      plain.some((_, at) =>
        name.every((word, i) => {
          const own = plain[at + i] ?? '';
          return i === name.length - 1 ? own.startsWith(word) : own === word;
        }),
      ),
    ) ||
    names.unspaced.some((name) => clauses.some((clause) => clause.includes(name)));
}
