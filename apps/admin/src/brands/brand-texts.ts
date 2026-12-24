import type { BrandFormState } from './brand-form.ts';
import type { BrandDetail, BrandLanguage, BrandText } from './types.ts';

// The translations of a brand's short description on the brand page (brands upgrade 3.2). Each one
// remembers which source text it was made from, so a change of the source marks it "Needs update".
// The server names a source text with a fingerprint only it can make; the page knows the saved
// one. A text written on this page remembers the source text that was on the page instead, and the
// save turns that into a fingerprint, or into none, which means the source text of the same save.

export interface TextDraft {
  readonly summary: string;
  /** The source text it was written or confirmed against on this page; null: as it is stored. */
  readonly source: string | null;
}
export type BrandTexts = Readonly<Record<string, TextDraft>>;

/** The saved source text and its fingerprint; there is none before a new brand is created. */
export interface SavedSource {
  readonly text: string;
  readonly fingerprint: string;
}

export type TextStatus = 'translated' | 'needs-update' | 'missing';

/** The badge colour of a status. */
export const TEXT_TONE: Readonly<Record<TextStatus, 'success' | 'attention' | 'neutral'>> = {
  translated: 'success',
  'needs-update': 'attention',
  missing: 'neutral',
};

type Texts = Pick<BrandFormState, 'summary' | 'texts'>;

const NONE: TextDraft = { summary: '', source: null };

export const textsOf = (texts: readonly BrandText[]): BrandTexts =>
  Object.fromEntries(texts.map(({ locale, summary }) => [locale, { summary, source: null }]));

export const savedSourceOf = (
  brand: Pick<BrandDetail, 'summary' | 'sourceFingerprint'>,
): SavedSource => ({ text: brand.summary ?? '', fingerprint: brand.sourceFingerprint });

export const draftOf = (form: Texts, locale: string): TextDraft => form.texts[locale] ?? NONE;

/** The texts with one language's text typed. The stored text typed again is no change. */
export function withText(form: Texts, saved: Texts, locale: string, summary: string): BrandTexts {
  const same = summary.trim() === draftOf(saved, locale).summary.trim();
  return {
    ...form.texts,
    [locale]: { summary, source: same ? null : form.summary.trim() },
  };
}

/** «Still correct»: the text stays and is taken as made from the present source text. */
export const confirmText = (form: Texts, locale: string): BrandTexts => ({
  ...form.texts,
  [locale]: { summary: draftOf(form, locale).summary, source: form.summary.trim() },
});

/** Whether a language's text (or what it was made from) differs from what is saved. */
export function textChanged(form: Texts, saved: Texts, locale: string): boolean {
  const draft = draftOf(form, locale);
  return (
    draft.summary.trim() !== draftOf(saved, locale).summary.trim() ||
    (draft.source !== null && draft.summary.trim() !== '')
  );
}

export const changedLocales = (form: Texts, saved: Texts): readonly string[] =>
  Object.keys(form.texts).filter((locale) => textChanged(form, saved, locale));

/** What a language's text is worth once the page is saved as it is now. */
export function textStatus(
  form: Texts,
  locale: string,
  source: SavedSource | null,
  stored: readonly BrandText[],
): TextStatus {
  const draft = draftOf(form, locale);
  if (draft.summary.trim() === '') return 'missing';
  // A new brand: every text is made from the source text it is created with.
  if (source === null) return 'translated';
  const now = form.summary.trim();
  if (draft.source !== null) {
    // With the source text back as saved, the save can only name the saved one.
    return draft.source === now || now === source.text.trim() ? 'translated' : 'needs-update';
  }
  if (now !== source.text.trim()) return 'needs-update';
  return stored.find((text) => text.locale === locale)?.status ?? 'translated';
}

/** The `texts` part of the page save: only the languages that changed; null removes a text. */
export function textsBodyOf(
  form: Texts,
  saved: Texts,
  source: SavedSource | null,
): readonly {
  readonly locale: string;
  readonly summary: string | null;
  readonly sourceFingerprint?: string;
}[] {
  const now = form.summary.trim();
  return changedLocales(form, saved).map((locale) => {
    const draft = draftOf(form, locale);
    const summary = draft.summary.trim();
    if (summary === '') return { locale, summary: null };
    // Made from the source text this same save writes: the server names that one itself.
    const fromThisSave = draft.source === now && now !== source?.text.trim();
    return source === null || fromThisSave
      ? { locale, summary }
      : { locale, summary, sourceFingerprint: source.fingerprint };
  });
}

/** One row of the languages table. */
export interface LanguageRow {
  readonly code: string;
  /** The name in the language itself, or in English, or the code. */
  readonly name: string;
  /** The English name when it says more than `name`. */
  readonly englishName: string | null;
  readonly direction: 'ltr' | 'rtl' | 'auto';
  readonly isSource: boolean;
  readonly isDefault: boolean;
  readonly isDraft: boolean;
  /** Turned off in Settings › Languages: its text is kept and only read. */
  readonly turnedOff: boolean;
  readonly writable: boolean;
}

/** The language's name in an English sentence. */
export const englishNameOf = (row: Pick<LanguageRow, 'name' | 'englishName'>): string =>
  row.englishName ?? row.name;

/**
 * The rows of the table: the source language first, then the others in the languages' own order.
 * Without the languages (they could not be loaded) only the source and the stored texts, by code
 * and read only. A stored text of a language that is no longer listed is kept with the turned-off
 * ones. `sourceLocale` is empty while it is not known (a new brand without the languages).
 */
export function languageRows(
  languages: readonly BrandLanguage[] | null,
  sourceLocale: string,
  stored: readonly string[],
): readonly LanguageRow[] {
  const row = (language: BrandLanguage): LanguageRow => {
    const name = language.nativeName ?? language.englishName ?? language.code;
    return {
      code: language.code,
      name,
      englishName: language.englishName === name ? null : language.englishName,
      direction: language.direction ?? 'auto',
      isSource: language.code === sourceLocale,
      isDefault: language.isDefault,
      isDraft: language.state === 'draft',
      // The source text stays in its place, also when the Market turned its language off.
      turnedOff: language.state === 'turned-off' && language.code !== sourceLocale,
      writable: language.writable,
    };
  };
  const unknown = (code: string): LanguageRow => ({
    code,
    name: code,
    englishName: null,
    direction: 'auto',
    isSource: code === sourceLocale,
    isDefault: false,
    isDraft: false,
    turnedOff: languages !== null && code !== sourceLocale,
    writable: false,
  });
  const listed = (languages ?? []).map(row);
  const known = new Set(listed.map(({ code }) => code));
  const extra = [...new Set([sourceLocale, ...stored])]
    .filter((code) => !known.has(code))
    .map(unknown);
  const rows = [...listed, ...extra];
  return [...rows.filter((each) => each.isSource), ...rows.filter((each) => !each.isSource)];
}

/** The languages a translation is written in: every writable one but the source. */
export const targetsOf = (rows: readonly LanguageRow[]): readonly LanguageRow[] =>
  rows.filter((row) => row.writable && !row.isSource);
