'use client';

import { Button, Menu, toast } from '@mondapac/ui';
import { isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel, partsText } from '../shared/intl.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { ApproveDialog } from './approve-dialog.tsx';
import { ApproveDraftsDialog } from './approve-drafts-dialog.tsx';
import { TranslatorFileMenu } from './file/translator-file-menu.tsx';
import { ReviewedDialog } from './reviewed-dialog.tsx';
import { createRowStore, type RowStore } from './row-store.ts';
import { TranslationsList, type TranslationDialog } from './translations-list.tsx';
import {
  LANGUAGE_COOKIE,
  TRANSLATIONS_HREF,
  TRANSLATION_LANGUAGES_PATH,
  TRANSLATIONS_PATH,
  TRANSLATION_APPROVE_PERMISSION,
  TRANSLATION_EDIT_PERMISSION,
  type TranslationLanguage,
} from './types.ts';

/**
 * CMS › Translations: the language choice (a menu with the language's own name; fixed text when the
 * account has one language), the status line (state, percent done, texts left, texts waiting for
 * approval) and the list. The chosen language stays in the address and in a cookie, so the
 * next visit opens the same one.
 */
export function TranslationsView({
  languages,
  initialLanguage,
  permissionKeys,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  /** At least one language: the page shows a message instead when the Market added none. */
  readonly languages: readonly [TranslationLanguage, ...TranslationLanguage[]];
  readonly initialLanguage: string;
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const locale = useLocale();
  const t = useTranslations('translations');
  const canEdit = permissionKeys.includes(TRANSLATION_EDIT_PERMISSION);
  const canApprove = permissionKeys.includes(TRANSLATION_APPROVE_PERMISSION);
  const [code, setCode] = useState(initialLanguage);
  const language = languages.find((each) => each.code === code) ?? languages[0];
  const [areas, setAreas] = useState<readonly string[]>([]);
  const [dialog, setDialog] = useState<TranslationDialog | null>(null);
  const [approvingDrafts, setApprovingDrafts] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [store] = useState<RowStore>(() => createRowStore());
  const [summary, setSummary] = useState<{
    readonly percent: number | null;
    readonly left: number | null;
    readonly waiting: number | null;
    readonly humanReview: number | null;
  }>({ percent: null, left: null, waiting: null, humanReview: null });

  // The numbers of the status line: the whole language, whatever the list's filters say.
  const readSummary = useCallback(async () => {
    const [counts, read] = await Promise.all([
      callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${TRANSLATIONS_PATH}/counts?language=${language.code}`,
      ),
      callApi<{ readonly languages: readonly TranslationLanguage[] }>(
        'GET',
        TRANSLATION_LANGUAGES_PATH,
      ),
    ]);
    const now = read.ok
      ? read.body.languages.find((each) => each.code === language.code)
      : undefined;
    setSummary({
      percent: now?.percent ?? null,
      humanReview: now?.humanReview ?? null,
      left: counts.ok ? (counts.body.counts['to-translate'] ?? null) : null,
      waiting: counts.ok ? (counts.body.counts['needs-approval'] ?? null) : null,
    });
  }, [language.code]);
  useEffect(() => {
    void readSummary();
  }, [readSummary, refresh]);

  const choose = useCallback(
    (next: string) => {
      if (next === code) return;
      setCode(next);
      setAreas([]);
      document.cookie = `${LANGUAGE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      window.history.replaceState(null, '', `${TRANSLATIONS_HREF}?language=${next}`);
    },
    [code],
  );

  const items = useMemo(
    () =>
      languages.map((each) => ({
        id: each.code,
        label:
          each.nativeName === languageLabel(each, locale)
            ? each.nativeName
            : `${isolate(each.nativeName, locale)} (${isolate(languageLabel(each, locale), locale)})`,
        checked: each.code === code,
        onSelect: () => choose(each.code),
      })),
    [languages, code, choose, locale],
  );

  const status = partsText(
    [
      t(`state.${language.state}`),
      summary.percent === null ? null : t('summary.done', { percent: summary.percent }),
      summary.left === null ? null : t('summary.left', { count: summary.left }),
      summary.waiting === null || summary.waiting === 0
        ? null
        : t('summary.waiting', { count: summary.waiting }),
      summary.humanReview === null || summary.humanReview === 0
        ? null
        : t('summary.human-review', { count: summary.humanReview }),
    ].filter((part): part is string => part !== null),
    locale,
  );

  const heading = (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      {languages.length > 1 ? (
        <Menu
          label={t('language.label')}
          text={language.nativeName}
          items={items}
          width="narrow"
          align="start"
          active
        />
      ) : (
        <span className="font-medium" lang={language.code}>
          {language.nativeName}
        </span>
      )}
      <span className="text-sm text-fg-muted" aria-live="polite">
        {status}
      </span>
      {canApprove ? (
        <Button variant="secondary" onClick={() => setApprovingDrafts(true)}>
          {t('bulk.open')}
        </Button>
      ) : null}
      {approvingDrafts ? (
        <ApproveDraftsDialog
          language={language}
          csrfToken={csrfToken}
          onClose={() => setApprovingDrafts(false)}
          onApproved={(close) => {
            if (close) setApprovingDrafts(false);
            setRefresh((value) => value + 1);
          }}
        />
      ) : null}
      {canEdit ? <TranslatorFileMenu language={language} /> : null}
    </div>
  );

  return (
    <TranslationsList
      key={language.code}
      language={language}
      areas={areas}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      csrfToken={csrfToken}
      zone={zone}
      store={store}
      canEdit={canEdit}
      canApprove={canApprove}
      onOpen={setDialog}
      refreshKey={refresh}
      onAnswer={(answer) => {
        if (answer.areas !== undefined && answer.areas.length > 0) setAreas(answer.areas);
      }}
      heading={heading}
      dialogs={
        dialog === null ? null : dialog.kind === 'reviewed' ? (
          <ReviewedDialog
            rows={dialog.rows}
            language={language}
            csrfToken={csrfToken}
            onClose={() => setDialog(null)}
            onFinished={() => {
              store.forget(dialog.rows.map((row) => row.id));
              setDialog(null);
              setRefresh((value) => value + 1);
            }}
          />
        ) : (
          <ApproveDialog
            rows={dialog.rows}
            leftOut={dialog.leftOut}
            language={language.code}
            languageName={languageLabel(language, locale)}
            store={store}
            csrfToken={csrfToken}
            onClose={() => {
              setDialog(null);
              void readSummary();
            }}
            onFinished={({ approved, refused, waiting }) => {
              if (approved > 0) toast.success(t('approve.done', { count: approved }));
              if (waiting > 0) toast.success(t('approve.waiting', { count: waiting }));
              if (refused === 0) {
                setDialog(null);
                setRefresh((value) => value + 1);
              }
            }}
          />
        )
      }
    />
  );
}
