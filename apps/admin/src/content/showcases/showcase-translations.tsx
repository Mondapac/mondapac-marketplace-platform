'use client';

import { Badge, Banner, Button, Dialog, TextField, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  TRANSLATION_LANGUAGES_PATH,
  TRANSLATIONS_HREF,
  TRANSLATIONS_SAVE_PATH,
  type TranslationKeyAnswer,
  type TranslationLanguage,
  type TranslationStatus,
} from '../../translations/types.ts';
import { problemOf } from '../../translations/writes.ts';

// The Translations window of a showcase (showcases phase 2, design v5 section 5, sample 14). The
// admin's own title, subtitle and fallback title are English; their translations live in the
// languages module's store under `showcase.<id>.`, the same store as Content › Translations, so a
// text saved here shows there and the other way round. Storefront syncs the words: a showcase never
// published is translated from its saved draft, a published one from its live version (a new title
// waits for its publish). Buyers see a translation only once it is Reviewed, else the English; a
// missing translation never blocks a publish.

/** The per-key list of one language (the languages module's own list, not the grouped one). */
export const SHOWCASE_TRANSLATIONS_PATH = 'languages/admin/translations';

/** `showcase.<id>.`: where the store keeps one showcase's texts. */
export const showcaseTextPrefix = (showcaseId: string): string => `showcase.${showcaseId}.`;

/** The texts a showcase can have, in the order the window shows them. */
const TEXT_KINDS = ['title', 'subtitle', 'fallback-title'] as const;
type TextKind = (typeof TEXT_KINDS)[number];

/** One key of one language as the store answers it. */
export interface ShowcaseTranslationRow {
  readonly key: string;
  readonly english: string;
  readonly status: TranslationStatus;
  readonly text: string | null;
  readonly version: number;
  readonly sensitive: boolean;
}

export interface ShowcaseLanguageTexts {
  readonly language: TranslationLanguage;
  readonly rows: readonly ShowcaseTranslationRow[];
}

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly languages: readonly ShowcaseLanguageTexts[] };

const kindOf = (prefix: string, key: string): TextKind | null => {
  const rest = key.startsWith(prefix) ? key.slice(prefix.length) : '';
  return (TEXT_KINDS as readonly string[]).includes(rest) ? (rest as TextKind) : null;
};

const sortRows = (prefix: string, rows: readonly ShowcaseTranslationRow[]) =>
  rows
    .filter((row) => kindOf(prefix, row.key) !== null && row.status !== 'obsolete')
    .sort(
      (a, b) =>
        TEXT_KINDS.indexOf(kindOf(prefix, a.key)!) - TEXT_KINDS.indexOf(kindOf(prefix, b.key)!),
    );

/** The weakest status over a language's texts: what the summary line names. */
const ORDER: readonly TranslationStatus[] = [
  'missing',
  'changed',
  'needs-approval',
  'draft',
  'reviewed',
];
export const languageStatus = (rows: readonly ShowcaseTranslationRow[]): TranslationStatus =>
  ORDER.find((status) => rows.some((row) => row.status === status)) ?? 'reviewed';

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

const TONE: Readonly<Record<TranslationStatus, BadgeTone>> = {
  missing: 'neutral',
  draft: 'neutral',
  reviewed: 'success',
  'needs-approval': 'attention',
  changed: 'attention',
  obsolete: 'neutral',
};

/**
 * Reads the languages the Market writes in (not its default) and, for each, the showcase's texts.
 * `enabled` false (no translation key) reads nothing.
 */
export function useShowcaseTranslations(showcaseId: string, enabled: boolean) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const prefix = showcaseTextPrefix(showcaseId);
    void (async () => {
      const read = await callApi<{ readonly languages: readonly TranslationLanguage[] }>(
        'GET',
        TRANSLATION_LANGUAGES_PATH,
      );
      if (!current) return;
      if (!read.ok) {
        setLoad({ state: 'failed' });
        return;
      }
      const languages = read.body.languages.filter((each) => each.state !== 'turned-off');
      const answers = await Promise.all(
        languages.map((language) =>
          callApi<{ readonly rows: readonly ShowcaseTranslationRow[] }>(
            'GET',
            `${SHOWCASE_TRANSLATIONS_PATH}?${new URLSearchParams({
              language: language.code,
              area: 'showcase',
              search: prefix,
              pageSize: '10',
            }).toString()}`,
          ),
        ),
      );
      if (!current) return;
      if (answers.some((answer) => !answer.ok)) {
        setLoad({ state: 'failed' });
        return;
      }
      setLoad({
        state: 'ready',
        languages: languages.map((language, index) => {
          const answer = answers[index]!;
          return { language, rows: answer.ok ? sortRows(prefix, answer.body.rows) : [] };
        }),
      });
    })();
    return () => {
      current = false;
    };
  }, [showcaseId, enabled, round]);
  return { load, reload };
}

/**
 * The «Translations» line of the Content section: the state of each language and the button that
 * opens the window. Without the translation key it only says so.
 */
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
  const { load, reload } = useShowcaseTranslations(showcaseId, canTranslate);
  const [open, setOpen] = useState(false);

  if (!canTranslate) {
    return <p className="m-0 text-sm text-fg-muted">{t('no-access')}</p>;
  }
  let summary: string;
  if (load.state === 'loading') summary = t('loading');
  else if (load.state === 'failed') summary = t('failed');
  else if (load.languages.length === 0) summary = t('no-languages');
  else if (load.languages.every((each) => each.rows.length === 0)) {
    summary = hasOwnTexts ? (published ? t('after-publish') : t('after-save')) : t('automatic');
  } else {
    summary = load.languages
      .map((each) =>
        t('language-state', {
          language: each.language.englishName,
          status: t(`status.${languageStatus(each.rows)}`),
        }),
      )
      .join(' · ');
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 min-w-0 text-sm text-fg">
        <span className="font-medium">{t('label')}</span> {summary}
      </p>
      <Button
        variant="secondary"
        size="sm"
        disabled={load.state !== 'ready' || load.languages.length === 0}
        onClick={() => setOpen(true)}
      >
        {t('open')}
      </Button>
      {open && load.state === 'ready' ? (
        <ShowcaseTranslationsDialog
          showcaseId={showcaseId}
          languages={load.languages}
          hasOwnTexts={hasOwnTexts}
          published={published}
          unsavedTexts={unsavedTexts}
          csrfToken={csrfToken}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}

type Problem = { readonly key: string; readonly message: string };

/**
 * The window: the English of each own text and a field per language. Save writes each changed
 * text (with the version it read, so a text someone saved meanwhile is refused, not overwritten).
 */
export function ShowcaseTranslationsDialog({
  showcaseId,
  languages,
  hasOwnTexts,
  published,
  unsavedTexts,
  csrfToken,
  onClose,
  onSaved,
}: {
  readonly showcaseId: string;
  readonly languages: readonly ShowcaseLanguageTexts[];
  readonly hasOwnTexts: boolean;
  readonly published: boolean;
  readonly unsavedTexts: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations('content.showcases.editor.translations');
  const te = useTranslations('translations.error');
  const prefix = showcaseTextPrefix(showcaseId);
  const fieldKey = (language: string, key: string) => `${language}\n${key}`;
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      languages.flatMap((each) =>
        each.rows.map((row) => [fieldKey(each.language.code, row.key), row.text ?? '']),
      ),
    ),
  );
  const [problems, setProblems] = useState<readonly Problem[]>([]);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const english = languages.find((each) => each.rows.length > 0)?.rows ?? [];

  const changed = languages.flatMap((each) =>
    each.rows.flatMap((row) => {
      const text = texts[fieldKey(each.language.code, row.key)] ?? '';
      return text.trim() !== '' && text !== (row.text ?? '')
        ? [{ language: each.language.code, row, text }]
        : [];
    }),
  );

  async function save() {
    if (inFlight.current || changed.length === 0) return;
    inFlight.current = true;
    setPending(true);
    setProblems([]);
    const found: Problem[] = [];
    for (const { language, row, text } of changed) {
      const result = await callApi<TranslationKeyAnswer>(
        'POST',
        TRANSLATIONS_SAVE_PATH,
        { language, key: row.key, text, expectedVersion: row.version },
        csrfToken,
      );
      if (!result.ok) {
        const named = problemOf(result.failure);
        found.push({
          key: fieldKey(language, row.key),
          message: te.has(named) ? te(named) : te('unknown'),
        });
      }
    }
    inFlight.current = false;
    setPending(false);
    if (found.length > 0) {
      setProblems(found);
      return;
    }
    onSaved();
  }

  const empty = english.length === 0;
  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} disabled={changed.length === 0} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {empty ? (
          <p className="m-0 text-sm text-fg">
            {hasOwnTexts ? (published ? t('after-publish') : t('after-save')) : t('automatic')}
          </p>
        ) : (
          <>
            {unsavedTexts ? (
              <Banner tone="info">{published ? t('unsaved-published') : t('unsaved')}</Banner>
            ) : null}
            {english.map((row) => {
              const kind = kindOf(prefix, row.key)!;
              return (
                <section
                  key={row.key}
                  className="flex flex-col gap-2"
                  aria-label={t(`kind.${kind}`)}
                >
                  <h3 className="m-0 text-sm font-semibold">{t(`kind.${kind}`)}</h3>
                  <p className="m-0 text-sm text-fg">
                    <span className="text-fg-muted">{t('english')}</span>{' '}
                    <span lang="en" dir="ltr">
                      {row.english}
                    </span>
                  </p>
                  {languages.map((each) => {
                    const own = each.rows.find((candidate) => candidate.key === row.key);
                    if (own === undefined) return null;
                    const id = fieldKey(each.language.code, row.key);
                    const problem = problems.find((p) => p.key === id)?.message;
                    return (
                      <TextField
                        key={id}
                        label={each.language.englishName}
                        status={
                          <span className="flex items-center gap-2">
                            <Badge tone={TONE[own.status]}>{t(`status.${own.status}`)}</Badge>
                            {own.sensitive ? (
                              <span className="text-xs text-fg-muted">{t('second-person')}</span>
                            ) : null}
                          </span>
                        }
                        value={texts[id] ?? ''}
                        placeholder={t('add')}
                        lang={each.language.code}
                        dir={each.language.direction}
                        autoComplete="off"
                        error={problem}
                        onChange={(event) =>
                          setTexts((previous) => ({ ...previous, [id]: event.target.value }))
                        }
                      />
                    );
                  })}
                </section>
              );
            })}
            <p className="m-0 text-sm text-fg-muted">{t('buyers-note')}</p>
          </>
        )}
        <p className="m-0 text-sm">
          <Link href={TRANSLATIONS_HREF} className="text-link underline">
            {t('all-translations')}
          </Link>
        </p>
      </div>
    </Dialog>
  );
}
