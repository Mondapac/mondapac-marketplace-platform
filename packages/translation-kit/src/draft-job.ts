import { createHash } from 'node:crypto';
import {
  certificateNamesIn,
  draftFindings,
  isCopiedText,
  termsIn,
  type DraftDoubt,
  type DraftFindings,
  type Glossary,
  type GlossaryEntry,
  type GlossaryTerm,
} from './draft-checks';
import { CERTIFICATE_NAMES, needsHumanReview } from './human-review';
import { checkTranslation, MessageSyntaxError, shapeOf } from './icu';
import type { TranslatableText } from './manifest';
import { translatorNote } from './notes';

// A drafting job: the platform's own texts of one language, cut into parts for a machine translator
// outside the product, and its answers judged and turned into the rows of an import file. Pure: the
// script `scripts/translation/drafts.mjs` reads and writes the files, and nothing here calls a model.

/** One English text to translate, once for all its places. */
export interface JobText {
  /** The fingerprint of the English. */
  readonly id: string;
  readonly english: string;
  /** Every key that shows this text: they say where it is. */
  readonly keys: readonly string[];
  /** What to keep and which plural forms to write; empty when there is nothing to say. */
  readonly note: string;
  /** The terms of the glossary in the text. */
  readonly terms: readonly string[];
}

export interface Job {
  /** For the translator. */
  readonly texts: readonly JobText[];
  /** The same in every language: taken over from the English, for nobody to translate. */
  readonly copied: readonly JobText[];
}

export function planJob(keys: readonly TranslatableText[], glossary: Glossary): Job {
  const byText = new Map<string, { english: string; keys: string[] }>();
  for (const { key, english, fingerprint } of keys) {
    const known = byText.get(fingerprint);
    if (known === undefined) byText.set(fingerprint, { english, keys: [key] });
    else known.keys.push(key);
  }
  const texts: JobText[] = [];
  const copied: JobText[] = [];
  for (const [id, { english, keys: places }] of byText) {
    const copy = isCopiedText(english);
    (copy ? copied : texts).push({
      id,
      english,
      keys: places,
      note: copy ? '' : translatorNote(english),
      terms: copy
        ? []
        : [
            ...termsIn(english, glossary.terms).map(({ term }) => term),
            ...certificateNamesIn(english, glossary).filter((name) => name in glossary.entries),
          ],
    });
  }
  return { texts, copied };
}

/** Cuts a list into parts of about `words` English words, in order: neighbours stay together. */
export function splitByWords<T extends { readonly english: string }>(
  texts: readonly T[],
  words: number,
): readonly (readonly T[])[] {
  const parts: T[][] = [];
  let left = 0;
  for (const text of texts) {
    if (left <= 0) {
      parts.push([]);
      left = words;
    }
    parts[parts.length - 1]?.push(text);
    left -= text.english.split(/\s+/u).length;
  }
  return parts;
}

/** The part of the glossary a list of texts needs, for the translator. */
export function glossaryFor(
  texts: readonly JobText[],
  glossary: Glossary,
): readonly { readonly term: string; readonly note?: string; readonly use: string }[] {
  const wanted = new Set(texts.flatMap(({ terms }) => terms));
  const names: readonly GlossaryTerm[] = glossary.certificateNames.map((term) => ({
    term,
    group: 'Certificates',
    note: 'The name of a certificate type. Use this word and no other.',
  }));
  return [...glossary.terms, ...names].flatMap(({ term, note }) => {
    const use: GlossaryEntry | undefined = glossary.entries[term];
    if (!wanted.has(term) || use === undefined) return [];
    return [{ term, ...(note === undefined ? {} : { note }), use: use[0] }];
  });
}

/** What the translator wrote for one text: the same everywhere, or other words at some keys. */
export type DraftAnswer =
  string | { readonly text: string; readonly except: Readonly<Record<string, string>> };

/** The answer of the second reading, which saw only the English and the translation. */
export type Verdict = { readonly same: true } | { readonly same: false; readonly why: string };

/** One pair for the second reading; `id` belongs to these exact words, so a later change asks again. */
export interface Reading {
  readonly id: string;
  readonly english: string;
  readonly text: string;
  readonly note: string;
}

export const readingId = (english: string, text: string): string =>
  createHash('sha256')
    .update(JSON.stringify([english, text]))
    .digest('hex')
    .slice(0, 16);

export interface JudgeContext {
  readonly language: string;
  readonly pluralCategories: readonly string[];
  readonly glossary: Glossary;
  /** Which of the two texts holds a claim word (the word lists of the shared kernel). */
  readonly claimsOf: (
    english: string,
    text: string,
  ) => { readonly english: boolean; readonly text: boolean };
  /** In the panels a new claim word is a doubt; everywhere else the text is refused. */
  readonly panel: boolean;
  /** By {@link readingId}. */
  readonly verdicts: ReadonlyMap<string, Verdict>;
}

export interface DraftRow {
  readonly key: string;
  readonly fingerprint: string;
  readonly text: string;
  readonly doubts: readonly DraftDoubt[];
  /** The doubts in words, for the reader: which term, and what the second reading said. */
  readonly details: string;
  /** A specialist human translator looks at it later ({@link needsHumanReview}). */
  readonly needsHumanReview: boolean;
}

export interface DraftProblem {
  readonly id: string;
  /** The text at this one key; left out: the text of all keys. */
  readonly key?: string;
  readonly code: string;
  readonly detail?: string;
}

export interface JudgedDraft {
  /** Rows for the import file. */
  readonly rows: readonly DraftRow[];
  /** What the translator has to repair first; its keys are not among the rows. */
  readonly problems: readonly DraftProblem[];
  /** The same doubts with their details, for the person who repairs or reads. */
  readonly doubts: readonly DraftProblem[];
  readonly readings: readonly Reading[];
}

/**
 * The columns of the import file beside the text's own one. That one is not named like the column of a
 * translator's file, so the ordinary import, which makes the person who uploads the author, refuses it.
 */
export const AI_DRAFT_COLUMNS = ['Key', 'Fingerprint', 'Check', 'Details', 'Model', 'Run'] as const;
/**
 * An optional column of the import file: `yes` asks for a specialist's look at the row. The server works the
 * flag out itself too, so a file adds one and never takes one away.
 */
export const HUMAN_REVIEW_COLUMN = 'Needs human review';
export const aiDraftColumn = (languageName: string): string => `AI draft: ${languageName}`;

/** The name of a model or a run: shown in the panel and kept in the history. */
export const AI_SOURCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/u;

/**
 * What the import checks again in a draft, whatever its file says: the errors, and the doubts that need no
 * glossary. The file is untrusted, so a doubt that it left out is found here.
 */
export function recheckDraft(draft: {
  readonly language: string;
  readonly english: string;
  readonly text: string;
}): { readonly errors: DraftFindings['errors']; readonly doubts: readonly DraftDoubt[] } {
  const bare: Glossary = { terms: [], entries: {}, keep: [], certificateNames: CERTIFICATE_NAMES };
  // A text whose braces do not match has no shape to compare: `checkTranslation` refuses it by name.
  if (![draft.english, draft.text].every(isMessage)) return { errors: [], doubts: [] };
  const { errors, doubts } = draftFindings({ ...draft, glossary: bare });
  // Without the names that stay in English, "words left in English" would be a guess.
  return {
    errors,
    doubts: doubts.map(({ code }) => code).filter((code) => code !== 'english-left'),
  };
}

function isMessage(text: string): boolean {
  try {
    shapeOf(text);
    return true;
  } catch (error) {
    if (error instanceof MessageSyntaxError) return false;
    throw error;
  }
}

/** The longest details of one row in the file. */
export const MAX_DETAILS = 500;

const NOTHING: JudgedDraft = { rows: [], problems: [], doubts: [], readings: [] };

/** Judges the translator's answer for one text. */
export function judgeDraft(text: JobText, answer: unknown, context: JudgeContext): JudgedDraft {
  const wrong = (code: string, detail?: string): JudgedDraft => ({
    ...NOTHING,
    problems: [{ id: text.id, code, ...(detail === undefined ? {} : { detail }) }],
  });
  if (answer === undefined) return wrong('draft.missing');
  const read = readAnswer(answer);
  if (read === null) return wrong('draft.invalid');
  const strange = Object.keys(read.except).find((key) => !text.keys.includes(key));
  if (strange !== undefined) return wrong('draft.key-unknown', strange);

  const variants = new Map<string, string[]>();
  for (const key of text.keys) {
    const words = Object.hasOwn(read.except, key) ? (read.except[key] as string) : read.text;
    variants.set(words, [...(variants.get(words) ?? []), key]);
  }
  const judged = [...variants].map(([words, keys]) => judgeWords(text, words, keys, context));
  return {
    rows: judged.flatMap(({ rows }) => rows),
    problems: judged.flatMap(({ problems }) => problems),
    doubts: judged.flatMap(({ doubts }) => doubts),
    readings: judged.flatMap(({ readings }) => readings),
  };
}

function readAnswer(answer: unknown): Exclude<DraftAnswer, string> | null {
  if (typeof answer === 'string') return { text: answer, except: {} };
  if (typeof answer !== 'object' || answer === null) return null;
  const { text, except } = answer as { text?: unknown; except?: unknown };
  if (typeof text !== 'string' || typeof except !== 'object' || except === null) return null;
  if (Object.values(except).some((words) => typeof words !== 'string')) return null;
  return { text, except: except as Record<string, string> };
}

function judgeWords(
  { id, english, keys: all, note }: JobText,
  words: string,
  keys: readonly string[],
  context: JudgeContext,
): JudgedDraft {
  const { language, pluralCategories, glossary, claimsOf, panel, verdicts } = context;
  // With other words at some keys, a problem names the first key of its words.
  const at = keys.length === all.length ? { id } : { id, key: keys[0] as string };
  const problems: DraftProblem[] = checkTranslation(english, words, {
    language,
    pluralCategories,
  }).map((problem) => ({ ...at, ...problem }));
  const doubts: DraftProblem[] = [];
  const doubt = (code: DraftDoubt, detail?: string) =>
    doubts.push({ ...at, code, ...(detail === undefined ? {} : { detail }) });

  if (problems.length === 0) {
    const found = draftFindings({ language, english, text: words, glossary });
    for (const code of found.errors) problems.push({ ...at, code: `draft.${code}` });
    for (const { code, detail } of found.doubts) doubt(code, detail);
    const claims = claimsOf(english, words);
    // The check knows no kinds of claims, so "certificate" could have become "halal certificate".
    if (claims.english) doubt('claim');
    else if (claims.text) {
      if (panel) doubt('new-claim');
      else problems.push({ ...at, code: 'claim.new-claim' });
    }
  }
  if (problems.length > 0) return { ...NOTHING, problems };

  const readings: Reading[] = [];
  if (!isCopiedText(english)) {
    const reading = { id: readingId(english, words), english, text: words, note };
    const verdict = verdicts.get(reading.id);
    if (verdict === undefined) {
      readings.push(reading);
      doubt('not-compared');
    } else if (!verdict.same) doubt('meaning', verdict.why);
  }
  const details = doubts
    .flatMap(({ code, detail }) => (detail === undefined ? [] : [`${code}: ${detail}`]))
    .join('; ')
    .slice(0, MAX_DETAILS);
  const codes = [...new Set(doubts.map(({ code }) => code as DraftDoubt))];
  return {
    rows: keys.map((key) => ({
      key,
      fingerprint: id,
      text: words,
      doubts: codes,
      details,
      needsHumanReview: needsHumanReview({ key, english, doubts: codes }),
    })),
    problems: [],
    doubts,
    readings,
  };
}
