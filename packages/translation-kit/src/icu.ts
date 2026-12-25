/**
 * The ICU message checks of a saved translation (ADR-0057 decision 9; design 6.1). A small,
 * strict parser for the message syntax the buyer site uses (`{name}`, `{n, number}`, `{d, date}`,
 * `{x, select, …}`, `{n, plural, …}`, `{n, selectordinal, …}`, `#`, rich tags `<b>…</b>`, and
 * apostrophe quoting). Anything it does not understand is a syntax problem, so a text it accepts
 * is a text the site's formatter accepts. Pure, no I/O, no dependency.
 */

export type ArgumentKind =
  'argument' | 'number' | 'date' | 'time' | 'select' | 'plural' | 'selectordinal';

/** What a message is made of, without its words. */
export interface MessageShape {
  /** Every placeholder name with the kinds it is used as ('argument' is a plain `{name}`). */
  readonly args: ReadonlyMap<string, ReadonlySet<ArgumentKind>>;
  /** Per select element: its placeholder and its branch names (sorted), in text order. */
  readonly selects: readonly { readonly name: string; readonly branches: readonly string[] }[];
  /** Per plural or selectordinal element: its categories and exact `=n` selectors. */
  readonly plurals: readonly {
    readonly name: string;
    readonly ordinal: boolean;
    readonly categories: readonly string[];
    readonly exact: readonly string[];
    /** Per branch (`one`, `=1`, …): whether it shows the number, and its words without arguments. */
    readonly branches: ReadonlyMap<string, PluralBranch>;
  }[];
  /** Rich tag names in text order (a tag used twice appears twice). */
  readonly tags: readonly string[];
  /** The words a reader sees, of every branch, without placeholders, tags and selectors. */
  readonly words: string;
  /** The parts of the message in text order, each with the plural branches it stands in. */
  readonly parts: readonly MessagePart[];
}

export interface PluralBranch {
  readonly name: string;
  readonly selector: string;
  /** All selectors of its plural. */
  readonly siblings: ReadonlySet<string>;
  readonly hasNumber: boolean;
  readonly words: string;
}

export interface MessagePart {
  readonly kind: 'argument' | 'tag' | 'words';
  /** The name of the argument or tag, or the words. */
  readonly value: string;
  readonly within: readonly PluralBranch[];
}

/**
 * The parts that a reader sees at once: the plurals of `name` show their branch `selector`, or `other`
 * when they have none of that name, and every other plural shows `other`. Of a `select` all branches count.
 */
export function partsShown(
  shape: MessageShape,
  name = '',
  selector = 'other',
): readonly MessagePart[] {
  return shape.parts.filter(({ within }) =>
    within.every((branch) => {
      const chosen = branch.name === name && branch.siblings.has(selector) ? selector : 'other';
      return branch.selector === chosen;
    }),
  );
}

export class MessageSyntaxError extends Error {
  constructor(readonly offset: number) {
    super('icu.syntax');
  }
}

const MAX_LENGTH = 20_000;
const MAX_DEPTH = 8;
const NAME = /^[^\s,{}<>#'"=:]+$/u;
const TAG_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const CATEGORY = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
/** The digit 1 on its own, in Latin, Arabic, Persian or Devanagari digits. */
const LITERAL_ONE =
  /(?<!\p{Nd}|\p{Nd}[.,\u066b\u066c])[1\u0661\u06f1\u0967](?!\p{Nd}|[.,\u066b\u066c]\p{Nd})/u;
const TYPES = new Set(['number', 'date', 'time', 'select', 'plural', 'selectordinal']);

/**
 * Whether the `one` branch stands for one thing only: it says "1" where `other` does not, or it has no
 * number although `other` has one.
 */
function oneWithoutNumber(branches: ReadonlyMap<string, PluralBranch>): boolean {
  const one = branches.get('one');
  const other = branches.get('other');
  if (one === undefined || other === undefined || one.hasNumber) return false;
  return other.hasNumber || (LITERAL_ONE.test(one.words) && !LITERAL_ONE.test(other.words));
}

interface OpenBranch extends PluralBranch {
  readonly siblings: Set<string>;
  hasNumber: boolean;
  words: string;
}

class Reader {
  readonly args = new Map<string, Set<ArgumentKind>>();
  readonly selects: { name: string; branches: string[] }[] = [];
  readonly plurals: {
    name: string;
    ordinal: boolean;
    categories: string[];
    exact: string[];
    branches: Map<string, PluralBranch>;
  }[] = [];
  /** The plural branches around the reader, the innermost last. */
  private readonly branches: OpenBranch[] = [];
  readonly parts: MessagePart[] = [];
  readonly tags: string[] = [];
  words = '';
  private i = 0;

  constructor(private readonly text: string) {}

  read(): void {
    this.message(0, false, null);
    if (this.i < this.text.length) throw new MessageSyntaxError(this.i);
  }

  private part(kind: MessagePart['kind'], value: string): void {
    this.parts.push({ kind, value, within: [...this.branches] });
  }

  private use(name: string, kind: ArgumentKind): void {
    this.part('argument', name);
    // The count written as `{count}` is a number of its branch like `#`.
    if (kind === 'argument' || kind === 'number') {
      for (const branch of this.branches) if (branch.name === name) branch.hasNumber = true;
      const inner = this.branches.at(-1);
      if (inner !== undefined) inner.words += ' ';
    }
    const kinds = this.args.get(name) ?? new Set<ArgumentKind>();
    kinds.add(kind);
    this.args.set(name, kinds);
  }

  private skipSpace(): void {
    while (this.i < this.text.length && /\s/u.test(this.text[this.i] ?? '')) this.i += 1;
  }

  /** A message up to `}` or `</closing>` or the end; stops before the closer. */
  private message(depth: number, inPlural: boolean, closing: string | null): void {
    if (depth > MAX_DEPTH) throw new MessageSyntaxError(this.i);
    const text = this.text;
    while (this.i < text.length) {
      const ch = text[this.i] as string;
      if (ch === '}') {
        if (depth === 0 && closing === null) throw new MessageSyntaxError(this.i);
        return;
      }
      if (ch === '{') {
        this.argument(depth);
        continue;
      }
      if (ch === '<') {
        const next = text[this.i + 1] ?? '';
        if (next === '/') {
          if (closing === null) throw new MessageSyntaxError(this.i);
          return;
        }
        if (/[A-Za-z]/u.test(next)) {
          this.tag(depth, inPlural);
          continue;
        }
        if (next === '!' || next === '?') throw new MessageSyntaxError(this.i);
        this.i += 1;
        continue;
      }
      const branch = this.branches.at(-1);
      if (ch === "'") {
        const from = this.i;
        this.quote(inPlural);
        const quoted = text.slice(from, this.i);
        const shown = /^'[{}<>#]/u.test(quoted) ? quoted.slice(1).replace(/'$/u, '') : "'";
        this.words += shown;
        this.part('words', shown);
        if (branch !== undefined) branch.words += quoted;
        continue;
      }
      if (branch !== undefined) {
        if (ch === '#') branch.hasNumber = true;
        branch.words += ch;
      }
      this.words += ch;
      this.part('words', ch);
      this.i += 1;
    }
    if (closing !== null) throw new MessageSyntaxError(this.i);
  }

  /** Apostrophe rules: `''` is one apostrophe; `'{`, `'}`, `'<`, `'>` (and `'#` in a plural) quote. */
  private quote(inPlural: boolean): void {
    const text = this.text;
    const next = text[this.i + 1];
    if (next === "'") {
      this.i += 2;
      return;
    }
    if (
      next === '{' ||
      next === '}' ||
      next === '<' ||
      next === '>' ||
      (inPlural && next === '#')
    ) {
      this.i += 1;
      while (this.i < text.length) {
        if (text[this.i] === "'") {
          if (text[this.i + 1] === "'") {
            this.i += 2;
            continue;
          }
          this.i += 1;
          return;
        }
        this.i += 1;
      }
      return; // an unclosed quote runs to the end, as ICU reads it
    }
    this.i += 1;
  }

  private tag(depth: number, inPlural: boolean): void {
    const text = this.text;
    const start = this.i;
    this.i += 1;
    let end = this.i;
    while (end < text.length && /[A-Za-z0-9_-]/u.test(text[end] as string)) end += 1;
    const name = text.slice(this.i, end);
    if (!TAG_NAME.test(name)) throw new MessageSyntaxError(start);
    this.i = end;
    if (text.startsWith('/>', this.i)) {
      this.i += 2;
      this.tags.push(name);
      this.part('tag', name);
      return;
    }
    if (text[this.i] !== '>') throw new MessageSyntaxError(this.i);
    this.i += 1;
    this.tags.push(name);
    this.part('tag', name);
    this.message(depth + 1, inPlural, name);
    const close = `</${name}>`;
    if (!text.startsWith(close, this.i)) throw new MessageSyntaxError(this.i);
    this.i += close.length;
  }

  private argument(depth: number): void {
    const text = this.text;
    this.words += ' ';
    this.i += 1; // {
    this.skipSpace();
    const nameStart = this.i;
    while (this.i < text.length && !/[\s,{}]/u.test(text[this.i] as string)) this.i += 1;
    const name = text.slice(nameStart, this.i);
    if (!NAME.test(name)) throw new MessageSyntaxError(nameStart);
    this.skipSpace();
    if (text[this.i] === '}') {
      this.i += 1;
      this.use(name, 'argument');
      return;
    }
    if (text[this.i] !== ',') throw new MessageSyntaxError(this.i);
    this.i += 1;
    this.skipSpace();
    const typeStart = this.i;
    while (this.i < text.length && /[a-z]/u.test(text[this.i] as string)) this.i += 1;
    const type = text.slice(typeStart, this.i);
    if (!TYPES.has(type)) throw new MessageSyntaxError(typeStart);
    this.skipSpace();
    const kind = type as Exclude<ArgumentKind, 'argument'>;
    if (kind === 'number' || kind === 'date' || kind === 'time') {
      if (text[this.i] === ',') {
        this.i += 1;
        const styleStart = this.i;
        while (this.i < text.length && text[this.i] !== '}' && text[this.i] !== '{') this.i += 1;
        if (this.i === styleStart || text[this.i] !== '}') throw new MessageSyntaxError(this.i);
      }
      if (text[this.i] !== '}') throw new MessageSyntaxError(this.i);
      this.i += 1;
      this.use(name, kind);
      return;
    }
    if (text[this.i] !== ',') throw new MessageSyntaxError(this.i);
    this.i += 1;
    this.skipSpace();
    const isPlural = kind === 'plural' || kind === 'selectordinal';
    if (isPlural && text.startsWith('offset:', this.i)) {
      this.i += 'offset:'.length;
      this.skipSpace();
      const digitsStart = this.i;
      while (this.i < text.length && /[0-9]/u.test(text[this.i] as string)) this.i += 1;
      if (this.i === digitsStart) throw new MessageSyntaxError(this.i);
      this.skipSpace();
    }
    const branches: string[] = [];
    const exact: string[] = [];
    const read = new Map<string, PluralBranch>();
    const siblings = new Set<string>();
    for (;;) {
      this.skipSpace();
      if (text[this.i] === '}') break;
      const selectorStart = this.i;
      while (this.i < text.length && !/[\s{}]/u.test(text[this.i] as string)) this.i += 1;
      const selector = text.slice(selectorStart, this.i);
      if (selector === '') throw new MessageSyntaxError(this.i);
      if (isPlural) {
        if (/^=[0-9]+$/u.test(selector)) exact.push(selector);
        else if (CATEGORY.has(selector)) branches.push(selector);
        else throw new MessageSyntaxError(selectorStart);
      } else {
        branches.push(selector);
      }
      this.skipSpace();
      if (text[this.i] !== '{') throw new MessageSyntaxError(this.i);
      this.i += 1;
      if (isPlural) {
        siblings.add(selector);
        this.branches.push({ name, selector, siblings, hasNumber: false, words: '' });
      }
      this.message(depth + 1, isPlural, null);
      this.words += '\n';
      const branch = isPlural ? this.branches.pop() : undefined;
      if (branch !== undefined) read.set(selector, branch);
      if (text[this.i] !== '}') throw new MessageSyntaxError(this.i);
      this.i += 1;
    }
    this.i += 1; // }
    this.words += ' ';
    if (branches.length === 0 || !branches.includes('other')) throw new MessageSyntaxError(this.i);
    if (new Set([...branches, ...exact]).size !== branches.length + exact.length) {
      throw new MessageSyntaxError(this.i);
    }
    this.use(name, kind);
    if (isPlural) {
      this.plurals.push({
        name,
        ordinal: kind === 'selectordinal',
        categories: branches.slice().sort(),
        exact: exact.slice().sort(),
        branches: read,
      });
    } else {
      this.selects.push({ name, branches: branches.slice().sort() });
    }
  }
}

/** The shape of a message; throws {@link MessageSyntaxError} when it is not valid. */
export function shapeOf(message: string): MessageShape {
  if (message.length > MAX_LENGTH) throw new MessageSyntaxError(MAX_LENGTH);
  const reader = new Reader(message);
  reader.read();
  return {
    args: reader.args,
    selects: reader.selects,
    plurals: reader.plurals,
    tags: reader.tags,
    words: reader.words,
    parts: reader.parts,
  };
}

export type TranslationProblemCode =
  | 'text.empty'
  | 'text.too-long'
  | 'text.control-character'
  | 'text.bidi-control'
  | 'icu.syntax'
  | 'icu.source-invalid'
  | 'icu.placeholder-missing'
  | 'icu.placeholder-extra'
  | 'icu.placeholder-type'
  | 'icu.select-branches'
  | 'icu.plural-forms'
  | 'icu.plural-one'
  | 'icu.tags';

/** A problem of a translation; `detail` names a placeholder, tag or category, never the text. */
export interface TranslationProblem {
  readonly code: TranslationProblemCode;
  readonly detail?: string;
}

/** C0 and C1 controls except tab, line feed and carriage return, and the line and paragraph separators. */
function hasControlCharacter(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
      return true;
    }
  }
  return false;
}

/** Directional embeddings, overrides and isolates (U+202A to U+202E, U+2066 to U+2069). */
function hasBidiControl(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return true;
  }
  return false;
}

const MAX_TRANSLATION_LENGTH = MAX_LENGTH;

/**
 * The languages whose plural form `one` is used for more numbers than 1: Persian and Hindi use it for 0
 * too, Russian for 21 and 31, Filipino for 2, 3 and 5. There a `one` branch has to show the number. Words
 * for exactly one thing go in a branch `=1`. `icu.spec.ts` compares the list with `Intl.PluralRules`.
 */
export const ONE_IS_NOT_ONLY_1: ReadonlySet<string> = new Set(['fa', 'fil', 'hi', 'ru']);

const nonPlain = (kinds: ReadonlySet<ArgumentKind> | undefined): string =>
  [...(kinds ?? [])]
    .filter((kind) => kind !== 'argument')
    .sort()
    .join('+');

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Every problem of `translation` as a translation of `english`: the text itself (empty, too long,
 * control and bidi-control characters), then its structure against the English: same placeholders
 * with the same kinds, the same `select` branches, every plural form of the language, and in every
 * plural form the English rich tags and placeholders. An exact `=n` branch is refused when the English lacks it, but `=1` may
 * always be added. In a language of {@link ONE_IS_NOT_ONLY_1} a `one` branch must show the number.
 * Empty list: the text may be saved.
 */
export function checkTranslation(
  english: string,
  translation: string,
  target: {
    /** The language code of the translation. */
    readonly language: string;
    /** Its CLDR cardinal plural categories. */
    readonly pluralCategories: readonly string[];
  },
): readonly TranslationProblem[] {
  const { language, pluralCategories } = target;
  const problems: TranslationProblem[] = [];
  if (translation.trim() === '') return [{ code: 'text.empty' }];
  if (translation.length > MAX_TRANSLATION_LENGTH) return [{ code: 'text.too-long' }];
  if (hasControlCharacter(translation)) problems.push({ code: 'text.control-character' });
  if (hasBidiControl(translation)) problems.push({ code: 'text.bidi-control' });
  let source: MessageShape;
  try {
    source = shapeOf(english);
  } catch {
    problems.push({ code: 'icu.source-invalid' });
    return problems;
  }
  let shape: MessageShape;
  try {
    shape = shapeOf(translation);
  } catch {
    problems.push({ code: 'icu.syntax' });
    return problems;
  }
  for (const name of source.args.keys()) {
    if (!shape.args.has(name)) problems.push({ code: 'icu.placeholder-missing', detail: name });
  }
  for (const [name, kinds] of shape.args) {
    const wanted = source.args.get(name);
    if (wanted === undefined) {
      problems.push({ code: 'icu.placeholder-extra', detail: name });
    } else if (nonPlain(wanted) !== nonPlain(kinds)) {
      problems.push({ code: 'icu.placeholder-type', detail: name });
    }
  }
  const selectsOf = (of: MessageShape): string[] =>
    of.selects.map((s) => `${s.name}:${s.branches.join('|')}`).sort();
  if (!sameList(selectsOf(source), selectsOf(shape))) {
    const wanted = new Set(selectsOf(source));
    for (const entry of selectsOf(shape)) {
      if (!wanted.has(entry))
        problems.push({ code: 'icu.select-branches', detail: entry.split(':')[0] });
    }
    for (const entry of wanted) {
      if (!selectsOf(shape).includes(entry)) {
        problems.push({ code: 'icu.select-branches', detail: entry.split(':')[0] });
      }
    }
  }
  for (const plural of shape.plurals) {
    const allowedExact = new Set(
      source.plurals.filter((p) => p.name === plural.name).flatMap((p) => p.exact),
    );
    for (const selector of plural.exact) {
      if (selector !== '=1' && !allowedExact.has(selector)) {
        problems.push({ code: 'icu.plural-forms', detail: `${plural.name}:${selector}` });
      }
    }
    if (plural.ordinal) continue;
    if (oneWithoutNumber(plural.branches) && ONE_IS_NOT_ONLY_1.has(language)) {
      problems.push({ code: 'icu.plural-one', detail: plural.name });
    }
    for (const category of pluralCategories) {
      if (!plural.categories.includes(category)) {
        problems.push({ code: 'icu.plural-forms', detail: `${plural.name}:${category}` });
      }
    }
    for (const category of plural.categories) {
      if (!pluralCategories.includes(category)) {
        problems.push({ code: 'icu.plural-forms', detail: `${plural.name}:${category}` });
      }
    }
  }
  const sourcePluralNames = new Set(source.plurals.map((p) => p.name));
  for (const plural of shape.plurals) {
    if (!sourcePluralNames.has(plural.name)) {
      problems.push({ code: 'icu.placeholder-type', detail: plural.name });
    }
  }
  problems.push(...branchProblems(source, shape, language));
  return dedupe(problems);
}

/**
 * The tags and placeholders of every text a reader can see, one plural branch after the other, against
 * the English of the same branch. A branch the English lacks (Russian `few`, an added `=1`) is held to
 * the English `one` or `other`; so is `one` in a language of {@link ONE_IS_NOT_ONLY_1}, because it is
 * shown for numbers whose English is `other`. A branch may leave out the number of a plural (its own, or
 * of one inside it), and nothing else.
 */
function branchProblems(
  source: MessageShape,
  shape: MessageShape,
  language: string,
): readonly TranslationProblem[] {
  const numbers = new Set(source.plurals.map(({ name }) => name));
  const shown = (of: MessageShape, name: string, selector: string) => {
    const parts = partsShown(of, name, selector);
    const values = (kind: MessagePart['kind']) =>
      parts.filter((part) => part.kind === kind).map(({ value }) => value);
    return {
      tags: values('tag'),
      placeholders: [...new Set(values('argument'))].filter((name) => !numbers.has(name)),
    };
  };
  const compare = (name: string, selector: string): readonly TranslationProblem[] => {
    const seen = shown(shape, name, selector);
    const hasSame = source.plurals.some((p) => p.name === name && p.branches.has(selector));
    const alone = hasSame && !(selector === 'one' && ONE_IS_NOT_ONLY_1.has(language));
    const results = (alone ? [selector] : ['one', 'other']).map((candidate) => {
      const wanted = shown(source, name, candidate);
      return [
        ...minus(wanted.placeholders, seen.placeholders).map(
          (detail) => ({ code: 'icu.placeholder-missing', detail }) as const,
        ),
        ...minus(seen.tags, wanted.tags).map((detail) => ({ code: 'icu.tags', detail }) as const),
        ...minus(wanted.tags, seen.tags).map((detail) => ({ code: 'icu.tags', detail }) as const),
      ];
    });
    return results.find((found) => found.length === 0) ?? (results.at(-1) as TranslationProblem[]);
  };
  return [
    ...compare('', 'other'),
    ...shape.plurals.flatMap(({ name, branches }) =>
      [...branches.keys()].flatMap((selector) => compare(name, selector)),
    ),
  ];
}

/** `from` without the entries of `other`, each taken away once. */
function minus(from: readonly string[], other: readonly string[]): readonly string[] {
  const left = [...from];
  for (const entry of other) {
    const at = left.indexOf(entry);
    if (at !== -1) left.splice(at, 1);
  }
  return left;
}

function dedupe(problems: readonly TranslationProblem[]): readonly TranslationProblem[] {
  const seen = new Set<string>();
  return problems.filter((problem) => {
    const id = `${problem.code}|${problem.detail ?? ''}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** One real placeholder of an English message, for the translator's notes (never words in branches). */
export interface PlaceholderNote {
  readonly name: string;
  readonly kind: ArgumentKind;
}

/**
 * The real placeholders and plural/select arguments of a message, from the full parse: a word
 * inside a branch is never one. A placeholder used both plainly and as plural or select is listed
 * once, as the plural or select. Messages that do not parse list nothing.
 */
export function describePlaceholders(message: string): readonly PlaceholderNote[] {
  let shape: MessageShape;
  try {
    shape = shapeOf(message);
  } catch {
    return [];
  }
  const notes: PlaceholderNote[] = [];
  for (const [name, kinds] of shape.args) {
    const special = [...kinds].filter((kind) => kind !== 'argument').sort();
    if (special.length === 0) notes.push({ name, kind: 'argument' });
    else for (const kind of special) notes.push({ name, kind });
  }
  return notes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
