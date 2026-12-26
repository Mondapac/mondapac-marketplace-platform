'use client';

import { Banner, Button, Menu, saveFile, toast } from '@mondapac/ui';
import { isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import type { ListPagingMode } from '../shared/paged-list/types.ts';
import { BlockedWordsList, type BlockedWordDialog } from './blocked-words-list.tsx';
import { CategoriesDialog } from './categories-dialog.tsx';
import { ScanDialog } from './scan-dialog.tsx';
import {
  AddWordsDialog,
  ImportDialog,
  MoveDialog,
  RemoveDialog,
  TestDialog,
} from './word-dialogs.tsx';
import {
  BLOCKED_WORDS_CATEGORIES_PATH,
  BLOCKED_WORDS_HREF,
  BLOCKED_WORDS_PATH,
  CONTENT_MANAGE_PERMISSION,
  LANGUAGE_COOKIE,
  languageOf,
  type BlockedWordAnswer,
  type BlockedWordCategory,
  type BlockedWordLanguage,
} from './types.ts';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Dialog =
  | BlockedWordDialog
  | { readonly kind: 'add' }
  | { readonly kind: 'import' }
  | { readonly kind: 'test' }
  | { readonly kind: 'scan' }
  | { readonly kind: 'categories' };

/**
 * Settings › Content › Blocked words: the language choice (a menu with the language's own name), the
 * status line (words held and the limit), the buttons of the page and the list. The chosen language
 * stays in the address and in a cookie, so the next visit opens the same one. A word added here
 * works wherever the list is used: the catalogue, the blog and the shop texts, reviews and their
 * replies, and the assistant, each as its category says.
 */
export function BlockedWordsView({
  languages: initialLanguages,
  initialLanguage,
  initialCategories,
  permissionKeys,
  csrfToken,
  paging,
  accountId,
  marketId,
  zone,
}: {
  readonly languages: readonly BlockedWordLanguage[];
  readonly initialLanguage: string;
  readonly initialCategories: readonly BlockedWordCategory[];
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly zone: string;
}) {
  const locale = useLocale();
  const t = useTranslations('blocked-words');
  const ts = useTranslations('blocked-words.suggest-scan');
  const canManage = permissionKeys.includes(CONTENT_MANAGE_PERMISSION);
  const [languages, setLanguages] = useState(initialLanguages);
  const [code, setCode] = useState(initialLanguage);
  const [categories, setCategories] = useState(initialCategories);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [refresh, setRefresh] = useState(0);
  // After words are added or imported: offer the scan of existing content (design section 4).
  const [suggestScan, setSuggestScan] = useState(false);
  const [summary, setSummary] = useState<{ readonly live: number; readonly limit: number } | null>(
    null,
  );
  const language =
    languages.find((each) => each.code === code) ?? languages[0] ?? languageOf(initialLanguage);

  const choose = useCallback(
    (next: string) => {
      if (next === code) return;
      setCode(next);
      setSummary(null);
      document.cookie = `${LANGUAGE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      window.history.replaceState(null, '', `${BLOCKED_WORDS_HREF}?language=${next}`);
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

  const readCategories = useCallback(async () => {
    const read = await callApi<{ readonly categories: readonly BlockedWordCategory[] }>(
      'GET',
      BLOCKED_WORDS_CATEGORIES_PATH,
    );
    if (read.ok) setCategories(read.body.categories);
  }, []);

  const changed = useCallback(() => {
    setRefresh((value) => value + 1);
    void readCategories();
  }, [readCategories]);

  const added = useCallback(() => {
    changed();
    setSuggestScan(true);
  }, [changed]);

  const onAnswer = useCallback((answer: BlockedWordAnswer) => {
    if (typeof answer.live === 'number' && typeof answer.limit === 'number') {
      setSummary({ live: answer.live, limit: answer.limit });
    }
    // A language that holds words but is not yet in the menu joins it.
    const extra = (answer.languages ?? []).filter((each) => each.live > 0);
    setLanguages((current) => {
      const missing = extra.filter((each) => !current.some((known) => known.code === each.code));
      if (missing.length === 0) return current;
      return [...current, ...missing.map((each) => languageOf(each.code, each.englishName))];
    });
  }, []);

  async function exportAll() {
    const work = (async () => {
      const response = await fetch(
        `/api/${BLOCKED_WORDS_PATH}/export?language=all&format=xlsx&view=live`,
        { credentials: 'same-origin', cache: 'no-store' },
      );
      if (!response.ok) throw new Error(t('export-all.unavailable'));
      const blob = new Blob([await response.arrayBuffer()], { type: XLSX_TYPE });
      saveFile(blob, `blocked-words-all-${new Date().toISOString().slice(0, 10)}.xlsx`);
    })();
    try {
      await toast.promise(
        work,
        {
          pending: t('export-all.pending'),
          success: t('export-all.done'),
          error: (error: unknown) =>
            error instanceof Error ? error.message : t('export-all.unavailable'),
        },
        { id: 'blocked-words-export-all' },
      );
    } catch {
      // The toast says what went wrong.
    }
  }

  const status =
    summary === null ? '' : t('summary.words', { live: summary.live, limit: summary.limit });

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
      {canManage ? (
        <Button onClick={() => setDialog({ kind: 'add' })}>{t('buttons.add')}</Button>
      ) : null}
      <Button variant="secondary" onClick={() => setDialog({ kind: 'test' })}>
        {t('buttons.test')}
      </Button>
      <Button variant="secondary" onClick={() => setDialog({ kind: 'categories' })}>
        {t('buttons.categories')}
      </Button>
      <Button variant="secondary" onClick={() => setDialog({ kind: 'scan' })}>
        {t('buttons.scan')}
      </Button>
      <Menu
        label={t('buttons.more')}
        items={[
          ...(canManage
            ? [
                {
                  id: 'import',
                  label: t('buttons.import'),
                  onSelect: () => setDialog({ kind: 'import' }),
                },
              ]
            : []),
          {
            id: 'export-all',
            label: t('buttons.export-all'),
            onSelect: () => void exportAll(),
          },
        ]}
      />
      {suggestScan ? (
        <div className="w-full">
          <Banner tone="info">
            <div className="flex flex-wrap items-center gap-3">
              <span>{ts('body')}</span>
              <Button
                variant="secondary"
                onClick={() => {
                  setSuggestScan(false);
                  setDialog({ kind: 'scan' });
                }}
              >
                {ts('action')}
              </Button>
              <Button variant="secondary" onClick={() => setSuggestScan(false)}>
                {ts('dismiss')}
              </Button>
            </div>
          </Banner>
        </div>
      ) : null}
    </div>
  );

  const close = () => setDialog(null);
  const dialogs =
    dialog === null ? null : dialog.kind === 'add' ? (
      <AddWordsDialog
        language={language}
        categories={categories}
        csrfToken={csrfToken}
        onClose={close}
        onChanged={added}
      />
    ) : dialog.kind === 'import' ? (
      <ImportDialog
        language={language}
        categories={categories}
        csrfToken={csrfToken}
        onClose={close}
        onChanged={added}
      />
    ) : dialog.kind === 'test' ? (
      <TestDialog categories={categories} csrfToken={csrfToken} onClose={close} />
    ) : dialog.kind === 'scan' ? (
      <ScanDialog csrfToken={csrfToken} onClose={close} />
    ) : dialog.kind === 'categories' ? (
      <CategoriesDialog
        categories={categories}
        canManage={canManage}
        csrfToken={csrfToken}
        onClose={() => {
          close();
          changed();
        }}
        onChanged={() => void readCategories()}
      />
    ) : dialog.kind === 'move' ? (
      <MoveDialog
        rows={dialog.rows}
        categories={categories}
        csrfToken={csrfToken}
        onClose={close}
        onChanged={changed}
      />
    ) : (
      <RemoveDialog rows={dialog.rows} csrfToken={csrfToken} onClose={close} onChanged={changed} />
    );

  return (
    <BlockedWordsList
      key={language.code}
      language={language}
      categories={categories}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      csrfToken={csrfToken}
      zone={zone}
      canManage={canManage}
      onOpen={setDialog}
      refreshKey={refresh}
      onAnswer={onAnswer}
      heading={heading}
      dialogs={dialogs}
    />
  );
}
