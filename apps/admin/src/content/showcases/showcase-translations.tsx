'use client';

import { useTranslations } from 'next-intl';
import {
  OwnTextTranslationsLine,
  useOwnTextTranslations,
  type LanguageTexts,
  type OwnTextRow,
  type OwnTexts,
} from '../../translations/own-texts.tsx';
import type { TranslationLanguage } from '../../translations/types.ts';

// The Translations window of a showcase (showcases phase 2, design v5 section 5, sample 14): the
// admin's own title, subtitle and fallback title, in the shared window of own-texts.tsx. Storefront
// syncs the words: a showcase never published is translated from its saved draft, a published one
// from its live version (a new title waits for its publish).

/** `showcase.<id>.`: where the store keeps one showcase's texts. */
export const showcaseTextPrefix = (showcaseId: string): string => `showcase.${showcaseId}.`;

/** The texts a showcase can have, in the order the window shows them. */
const TEXT_KINDS = ['title', 'subtitle', 'fallback-title'] as const;
type TextKind = (typeof TEXT_KINDS)[number];

export type ShowcaseTranslationRow = OwnTextRow;
export type ShowcaseLanguageTexts = LanguageTexts;

const textsOfShowcase = (showcaseId: string): OwnTexts => ({
  prefix: showcaseTextPrefix(showcaseId),
  area: 'showcase',
  kinds: TEXT_KINDS,
  messages: 'content.showcases.editor.translations',
});

/** The admin's own texts of a version's config (automatic texts are null and need no translation). */
export function ownTextsOf(
  config: {
    readonly title?: string | null;
    readonly subtitle?: string | null;
    readonly fallback?: object | null;
  } | null,
): ReadonlyMap<TextKind, string> {
  const texts = new Map<TextKind, string>();
  if (config === null) return texts;
  const fallbackTitle =
    config.fallback !== null && config.fallback !== undefined && 'title' in config.fallback
      ? (config.fallback as { readonly title?: unknown }).title
      : null;
  for (const [kind, text] of [
    ['title', config.title],
    ['subtitle', config.subtitle],
    ['fallback-title', fallbackTitle],
  ] as const) {
    if (typeof text === 'string' && text.trim() !== '') texts.set(kind, text);
  }
  return texts;
}

/**
 * The languages whose buyers would see English for one of these texts after a publish: a text has
 * no Reviewed translation of exactly this English (a new or changed English is "English changed"
 * once published). Draft languages have no buyers yet and are left out. The publish window warns with them; it never stops a publish.
 */
export function untranslatedLanguages(
  showcaseId: string,
  texts: ReadonlyMap<TextKind, string>,
  languages: readonly ShowcaseLanguageTexts[],
): readonly TranslationLanguage[] {
  if (texts.size === 0) return [];
  const prefix = showcaseTextPrefix(showcaseId);
  // Only a published language has buyers: a draft language is not warned about.
  return languages
    .filter((each) => each.language.state === 'published')
    .filter((each) =>
      [...texts].some(([kind, english]) => {
        const row = each.rows.find((candidate) => candidate.key === `${prefix}${kind}`);
        return row === undefined || row.status !== 'reviewed' || row.english !== english;
      }),
    )
    .map((each) => each.language);
}

/** The Market's languages and the showcase's texts in each; `enabled` false reads nothing. */
export const useShowcaseTranslations = (showcaseId: string, enabled: boolean) =>
  useOwnTextTranslations(textsOfShowcase(showcaseId), enabled);

/** The «Translations» line of the Content section, and its window. */
export function ShowcaseTranslationsLine({
  showcaseId,
  canTranslate,
  hasOwnTexts,
  published,
  unsavedTexts,
  csrfToken,
}: {
  readonly showcaseId: string;
  readonly canTranslate: boolean;
  /** The form holds an own title, subtitle or fallback title (not only automatic ones). */
  readonly hasOwnTexts: boolean;
  /** The showcase was published once: its live words are the ones translated. */
  readonly published: boolean;
  /** The form's own texts differ from the saved ones. */
  readonly unsavedTexts: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('content.showcases.editor.translations');
  return (
    <OwnTextTranslationsLine
      texts={textsOfShowcase(showcaseId)}
      canTranslate={canTranslate}
      emptyNote={hasOwnTexts ? (published ? t('after-publish') : t('after-save')) : t('automatic')}
      unsavedNote={unsavedTexts ? (published ? t('unsaved-published') : t('unsaved')) : null}
      csrfToken={csrfToken}
    />
  );
}
