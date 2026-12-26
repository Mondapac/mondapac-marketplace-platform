'use client';

import { Badge, Banner, Button, Dialog, TextField, type BadgeTone } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel, partsText } from '../shared/intl.ts';
import {
  TRANSLATION_LANGUAGES_PATH,
  TRANSLATIONS_HREF,
  TRANSLATIONS_SAVE_PATH,
  type TranslationKeyAnswer,
  type TranslationLanguage,
  type TranslationStatus,
} from './types.ts';
import { problemOf } from './writes.ts';

// The Translations window of one record's own texts (a showcase, a popup). The admin writes them in
// English; their translations live in the languages module's store under the record's own prefix,
// the same store as Content › Translations, so a text saved here shows there and the other way
// round. The record's module syncs the words after a save or a publish. Buyers see a translation
// only once it is Reviewed, else the English; a missing translation never blocks anything.

/** The per-key list of one language (the languages module's own list, not the grouped one). */
export const TEXT_TRANSLATIONS_PATH = 'languages/admin/translations';

/** Where one record's texts are in the store, and the words of its window. */
export interface OwnTexts {
  /** `showcase.<id>.` or `page.p-<id>.`. */
  readonly prefix: string;
  readonly area: 'showcase' | 'page';
  /** The texts it can have, by the end of their key, in the order the window shows them. */
  readonly kinds: readonly string[];
  /** Both hold the same keys, with a `kind.<kind>` for each text. */
  readonly messages: 'content.showcases.editor.translations' | 'content.popups.translations';
}

/** One key of one language as the store answers it. */
export interface OwnTextRow {
  readonly key: string;
  readonly english: string;
  readonly status: TranslationStatus;
  readonly text: string | null;
  readonly version: number;
  readonly sensitive: boolean;
}

export interface LanguageTexts {
  readonly language: TranslationLanguage;
  readonly rows: readonly OwnTextRow[];
}

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly languages: readonly LanguageTexts[] };

const kindOf = ({ prefix, kinds }: OwnTexts, key: string): string | undefined =>
  kinds.find((kind) => key === `${prefix}${kind}`);

const sortRows = (texts: OwnTexts, rows: readonly OwnTextRow[]) =>
  texts.kinds.flatMap((kind) =>
    rows.filter((row) => row.key === `${texts.prefix}${kind}` && row.status !== 'obsolete'),
  );

/** The weakest status over a language's texts: what the summary line names. */
const ORDER: readonly TranslationStatus[] = [
  'missing',
  'changed',
  'needs-approval',
  'draft',
  'reviewed',
];
export const languageStatus = (rows: readonly OwnTextRow[]): TranslationStatus =>
  ORDER.find((status) => rows.some((row) => row.status === status)) ?? 'reviewed';

const TONE: Readonly<Record<TranslationStatus, BadgeTone>> = {
  missing: 'neutral',
  draft: 'neutral',
  reviewed: 'success',
  'needs-approval': 'attention',
  changed: 'attention',
  obsolete: 'neutral',
};

/**
 * Reads the languages the Market writes in (not its default) and, for each, the record's texts.
 * `enabled` false (no translation key) reads nothing.
 */
export function useOwnTextTranslations(texts: OwnTexts, enabled: boolean) {
  const { prefix, area, kinds, messages } = texts;
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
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
          callApi<{ readonly rows: readonly OwnTextRow[] }>(
            'GET',
            `${TEXT_TRANSLATIONS_PATH}?${new URLSearchParams({
              language: language.code,
              area,
              search: prefix,
              pageSize: String(Math.max(10, kinds.length)),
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
          return {
            language,
            rows: answer.ok ? sortRows({ prefix, area, kinds, messages }, answer.body.rows) : [],
          };
        }),
      });
    })();
    return () => {
      current = false;
    };
  }, [prefix, area, kinds, messages, enabled, round]);
  return { load, reload };
}

/**
 * The «Translations» line of an editor's Content section: the state of each language and the button that
 * opens the window. Without the translation key it only says so.
 */
export function OwnTextTranslationsLine({
  texts,
  canTranslate,
  emptyNote,
  unsavedNote,
  csrfToken,
}: {
  /** A constant of the caller for one record (its `kinds` are compared by reference). */
  readonly texts: OwnTexts;
  readonly canTranslate: boolean;
  /** Said when the store holds none of the texts yet. */
  readonly emptyNote: string;
  /** Said in the window when the form or draft holds other words than the ones translated. */
  readonly unsavedNote: string | null;
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  // messages: by caller
  const t = useTranslations(texts.messages);
  const { load, reload } = useOwnTextTranslations(texts, canTranslate);
  const [open, setOpen] = useState(false);

  if (!canTranslate) {
    return <p className="m-0 text-sm text-fg-muted">{t('no-access')}</p>;
  }
  let summary: string;
  if (load.state === 'loading') summary = t('loading');
  else if (load.state === 'failed') summary = t('failed');
  else if (load.languages.length === 0) summary = t('no-languages');
  else if (load.languages.every((each) => each.rows.length === 0)) {
    summary = emptyNote;
  } else {
    summary = partsText(
      load.languages.map((each) =>
        t('language-state', {
          language: languageLabel(each.language, locale),
          status: t(`status.${languageStatus(each.rows)}`),
        }),
      ),
      locale,
    );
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
        <OwnTextTranslationsDialog
          texts={texts}
          languages={load.languages}
          emptyNote={emptyNote}
          unsavedNote={unsavedNote}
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
export function OwnTextTranslationsDialog({
  texts: own,
  languages,
  emptyNote,
  unsavedNote,
  csrfToken,
  onClose,
  onSaved,
}: {
  readonly texts: OwnTexts;
  readonly languages: readonly LanguageTexts[];
  readonly emptyNote: string;
  readonly unsavedNote: string | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const locale = useLocale();
  // messages: by caller
  const t = useTranslations(own.messages);
  const te = useTranslations('translations.error');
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
          <p className="m-0 text-sm text-fg">{emptyNote}</p>
        ) : (
          <>
            {unsavedNote === null ? null : <Banner tone="info">{unsavedNote}</Banner>}
            {english.map((row) => {
              const kind = kindOf(own, row.key)!;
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
                    const saved = each.rows.find((candidate) => candidate.key === row.key);
                    if (saved === undefined) return null;
                    const id = fieldKey(each.language.code, row.key);
                    const problem = problems.find((p) => p.key === id)?.message;
                    return (
                      <TextField
                        key={id}
                        label={languageLabel(each.language, locale)}
                        status={
                          <span className="flex items-center gap-2">
                            <Badge tone={TONE[saved.status]}>{t(`status.${saved.status}`)}</Badge>
                            {saved.sensitive ? (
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
