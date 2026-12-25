import { partsShown, shapeOf, type MessageShape } from './icu';

// The checks of a translation that a machine wrote, on top of `checkTranslation`. Pure: no I/O. An error
// stops a draft; a doubt only marks it, so that the person who approves it reads it with more care and
// it is never approved together with others.

export type DraftErrorCode =
  /** A digit that is not 0 to 9: every language shows Latin digits (ADR-0068). */
  | 'digits'
  /** An address of the English (`/help`, `https://…`, an email address) is gone or changed. */
  | 'link-changed'
  /** An invisible sign: a direction mark, a zero-width space or a tag character. */
  | 'invisible';

/** Why a draft is doubtful. The import of AI drafts knows exactly these names. */
export const DRAFT_DOUBTS = [
  /** A term of the glossary is in the English and its translation is not in the text. */
  'glossary',
  /** Words of the English are left in the text. */
  'english-left',
  /** Much longer or much shorter than the English. */
  'length',
  /** `other` of the English shows the number and a form for many of the translation does not. */
  'number',
  /** The English names a certificate type: people choose that word. */
  'certificate-name',
  /** The English holds a claim word: the reader sees to it that the text claims the same, no more. */
  'claim',
  /** A claim word, and the English has none. */
  'new-claim',
  /** The second reading found another meaning than the English. */
  'meaning',
  /** No second reading of this text. */
  'not-compared',
] as const;
export type DraftDoubt = (typeof DRAFT_DOUBTS)[number];

/** The translations of a term: the first is the one to write, the others are accepted too. */
export type GlossaryEntry = readonly [string, ...string[]];

export interface GlossaryTerm {
  readonly term: string;
  readonly group: string;
  /** What the term means here, for the translator. */
  readonly note?: string;
  /**
   * False for a word that ordinary sentences also use in another sense ("in order to", "open"): it is
   * given to the translator, and its absence is no doubt.
   */
  readonly check?: false;
}

export interface Glossary {
  readonly terms: readonly GlossaryTerm[];
  /** Per term, its translations in one language; also per certificate name whose word a person has chosen. */
  readonly entries: Readonly<Record<string, GlossaryEntry>>;
  /** Names that stay as they are in every language (Mondapac, Stripe, SKU). */
  readonly keep: readonly string[];
  /** Names of certificate types: people translate them (ADR-0019 R10). */
  readonly certificateNames: readonly string[];
}

/** The answer in the file for a text without a doubt, so that an emptied cell never reads as one. */
export const NO_DOUBT = 'ok';

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/** The words a reader sees, or the whole text when it is not a valid message. */
function visible(message: string): string {
  try {
    return shapeOf(message).words;
  } catch {
    return message;
  }
}

/** The English term as a word of a text, in the singular or the plural. */
function termPattern(term: string): RegExp {
  const parts = term.split(' ').map(escape);
  const last = parts.pop() as string;
  const ending = /[^aeiou]y$/iu.test(last)
    ? `(?:${last}|${last.slice(0, -1)}ies)`
    : `${last}(?:s|es)?`;
  return new RegExp(
    `(?<![\\p{L}\\p{N}-])${[...parts, ending].join('\\s+')}(?![\\p{L}\\p{N}-])`,
    'giu',
  );
}

/** The terms of the glossary that the English uses; a longer one hides the shorter ones inside it. */
export function termsIn(english: string, terms: readonly GlossaryTerm[]): readonly GlossaryTerm[] {
  let rest = visible(english);
  const found: GlossaryTerm[] = [];
  for (const term of [...terms].sort((a, b) => b.term.length - a.term.length)) {
    const without = rest.replace(termPattern(term.term), ' \u0000 ');
    if (without === rest) continue;
    rest = without;
    found.push(term);
  }
  return found;
}

/** The certificate types that the English names, also joined by a hyphen ("halal-certified"). */
export function certificateNamesIn(english: string, glossary: Glossary): readonly string[] {
  const words = visible(english).replaceAll('-', ' ');
  return glossary.certificateNames.filter((name) => termPattern(name).test(words));
}

/** Letters only, without case, accents and marks, so that spelling variants compare equal. */
const fold = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\p{M}\u0640\u200d]/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/** Whether a text holds a translation of a term; the end of a longer word may differ (cases, plurals). */
function holds(text: string, wanted: string): boolean {
  const words = fold(wanted);
  if (NO_SPACES.test(words)) return text.replace(/ /gu, '').includes(words.replace(/ /gu, ''));
  return words.split(' ').every((full) => {
    // The Arabic article comes and goes with the grammar.
    const word = /^\u0627\u0644\p{L}{3}/u.test(full) ? full.slice(2) : full;
    const stem = word.length <= 4 ? word : word.slice(0, Math.max(4, Math.ceil(word.length * 0.7)));
    return text.includes(stem);
  });
}

const ADDRESS =
  /(?:https?:)?\/\/[!-;=?-z|~]*|www\.[!-;=?-z|~]+|(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.]+|(?<![A-Za-z0-9/<])\/[a-z][\w/-]*(?:\.\w+)*/giu;

/** The addresses of a text without the sign that ends the sentence: both languages hold the same ones. */
export const addressesOf = (words: string): ReadonlySet<string> =>
  new Set([...words.matchAll(ADDRESS)].map(([found]) => withoutEnd(found)));

/** Cut by hand: `[…]+$` reads a long run of signs again from each of them. */
function withoutEnd(address: string): string {
  let end = address.length;
  while (end > 0 && `.,;:?!)'"`.includes(address.charAt(end - 1))) end -= 1;
  return address.slice(0, end);
}

// Soft hyphens, direction marks, zero-width spaces, blank letters, the byte order mark and tag characters. The
// zero-width joiners stay: Persian and Hindi are written with them.
const INVISIBLE =
  /[\u00ad\u061c\u115f\u1160\u180e\u2800\u3164\uffa0\u200b\u200e\u200f\u2060-\u2065\ufeff\u{e0000}-\u{e007f}]/u;

/** A text with nothing to translate: an address, or only placeholders, digits and signs. */
export function isCopiedText(english: string): boolean {
  if (/^(?:\/|#)[^\s{}]*$/u.test(english) || /^https?:\/\/\S*$/u.test(english)) return true;
  const words = visible(english);
  // Commas and arrows differ per language, so such a text is translated like any other.
  return !/[\p{L},;?\u2190-\u21ff]/u.test(words);
}

const LATIN_LANGUAGES: ReadonlySet<string> = new Set(['it', 'fil', 'ms', 'de']);
const DENSE_LANGUAGES: ReadonlySet<string> = new Set(['zh', 'ja', 'ko']);

/** English words left in a text, apart from names that stay and from words the English gives as a code. */
function leavesEnglish(
  english: string,
  text: string,
  language: string,
  glossary: Glossary,
): boolean {
  const kept = new Set(
    [
      ...glossary.keep,
      ...glossary.certificateNames.filter((name) => holds(fold(text), name)),
      ...(LATIN_LANGUAGES.has(language) ? [] : Object.values(glossary.entries).flat()),
    ]
      .flatMap((name) => name.split(/[^\p{L}\p{N}]+/u))
      .map((word) => word.toLowerCase()),
  );
  const latin = (from: string) =>
    [...from.replace(ADDRESS, ' ').matchAll(/[A-Za-z][A-Za-z'’]*/gu)].map(([word]) => word);
  if (fold(text) === fold(english)) {
    // Right only for names that stay and for a word that the glossary leaves in English.
    const term = Object.values(glossary.entries).flat();
    return (
      !term.some((word) => fold(word) === fold(text)) &&
      latin(text).some((word) => !kept.has(word.toLowerCase()))
    );
  }
  if (LATIN_LANGUAGES.has(language)) {
    const source = ` ${latin(english).join(' ').toLowerCase()} `;
    const words = latin(text);
    if (words.length === 0) return false;
    const same = (from: readonly string[]) => source.includes(` ${from.join(' ').toLowerCase()} `);
    if (words.length >= 3 && words.length < 5)
      return same(words) && !words.every((w) => kept.has(w.toLowerCase()));
    return words.some((_, i) => i + 5 <= words.length && same(words.slice(i, i + 5)));
  }
  return latin(text).some(
    (word) => word.length > 1 && word !== word.toUpperCase() && !kept.has(word.toLowerCase()),
  );
}

/** The length of what a reader sees at once: of a plural, only its form `other`. */
function lengthOf(shape: MessageShape): number {
  return partsShown(shape)
    .map(({ kind, value }) => (kind === 'words' ? value : ''))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim().length;
}

/** The plural whose English `other` shows the number while a form of the text for many things does not. */
function lostNumber(english: MessageShape, text: MessageShape): string | undefined {
  const shown = new Set(
    english.plurals.filter((p) => p.branches.get('other')?.hasNumber).map(({ name }) => name),
  );
  return text.plurals.find(
    ({ name, branches }) =>
      shown.has(name) &&
      ['few', 'many', 'other'].some((form) => branches.get(form)?.hasNumber === false),
  )?.name;
}

/** Whether the length says that something was left out or added. */
function oddLength(english: MessageShape, text: MessageShape, language: string): boolean {
  const from = lengthOf(english);
  const to = lengthOf(text);
  if (from === 0) return false;
  const dense = DENSE_LANGUAGES.has(language);
  if (to > from * (dense ? 1.5 : 2) + 12) return true;
  return from >= 40 && to < from * (dense ? 0.18 : 0.4);
}

export interface DraftText {
  readonly language: string;
  readonly english: string;
  readonly text: string;
  readonly glossary: Glossary;
}

export interface DraftFindings {
  readonly errors: readonly DraftErrorCode[];
  readonly doubts: readonly { readonly code: DraftDoubt; readonly detail?: string }[];
}

/**
 * What a script can see in a drafted translation that passed `checkTranslation`: wrong digits and lost
 * addresses (errors), and the doubts about the glossary, words left in English, the length and the name
 * of a certificate type. `claim`, `new-claim`, `meaning` and `not-compared` come from other checks.
 */
export function draftFindings({ language, english, text, glossary }: DraftText): DraftFindings {
  if (isCopiedText(english)) {
    return { errors: text === english ? [] : ['link-changed'], doubts: [] };
  }
  const source = visible(english);
  const target = visible(text);
  const errors: DraftErrorCode[] = [];
  if (/(?![0-9])\p{Nd}/u.test(target)) errors.push('digits');
  const wanted = addressesOf(source);
  const found = addressesOf(target);
  // "Price/kg": a slash after a word is no address, also when the translation's word is not Latin.
  const added = [...found].some(
    (address) => !wanted.has(address) && !(address.startsWith('/') && source.includes(address)),
  );
  if (added || [...wanted].some((address) => !found.has(address))) {
    errors.push('link-changed');
  }
  if (INVISIBLE.test(text)) errors.push('invisible');

  const doubts: { code: DraftDoubt; detail?: string }[] = [];
  const folded = fold(target);
  for (const { term, check } of termsIn(english, glossary.terms)) {
    const entry = glossary.entries[term];
    if (check === false || entry === undefined) continue;
    if (!entry.some((wanted) => holds(folded, wanted)))
      doubts.push({ code: 'glossary', detail: term });
  }
  for (const name of certificateNamesIn(english, glossary)) {
    // Always for a person to read, also when the text holds the word that people chose.
    doubts.push({ code: 'certificate-name', detail: name });
    const entry = glossary.entries[name];
    if (entry !== undefined && !entry.some((wanted) => holds(folded, wanted)))
      doubts.push({ code: 'glossary', detail: name });
  }
  if (leavesEnglish(source, target, language, glossary)) doubts.push({ code: 'english-left' });
  const shapes = { english: shapeOf(english), text: shapeOf(text) };
  if (oddLength(shapes.english, shapes.text, language)) doubts.push({ code: 'length' });
  const number = lostNumber(shapes.english, shapes.text);
  if (number !== undefined) doubts.push({ code: 'number', detail: number });
  return { errors, doubts };
}
