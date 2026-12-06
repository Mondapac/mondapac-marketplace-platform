'use client';

import { Button, Dialog, SettingsPage, SettingsSection } from '@mondapac/ui';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { AddLanguageDialog } from './add-language-dialog.tsx';
import { HistoryList } from './history-list.tsx';
import { LanguageStateBadge } from './state-badge.tsx';
import {
  COVERAGE_PATH,
  LANGUAGES_PATH,
  languageHref,
  languagePath,
  type LanguageHistory,
  type LanguageHistoryEntry,
  type MarketLanguage,
  type LanguageCoverage,
  type MarketLanguages,
  type TranslationCoverage,
} from './types.ts';

/** Settings › Languages: the Market's buyer languages, one row each (always under 50 rows). */
export function LanguagesPanel({
  initial,
  initialCoverage = null,
  csrfToken,
  canManage,
}: {
  readonly initial: MarketLanguages;
  /** The coverage of every added language; null when it could not be read (dashes show). */
  readonly initialCoverage?: TranslationCoverage | null;
  readonly csrfToken: string;
  readonly canManage: boolean;
}) {
  const t = useTranslations('languages');
  const [data, setData] = useState(initial);
  const [coverage, setCoverage] = useState(initialCoverage);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState<
    readonly LanguageHistoryEntry[] | 'loading' | 'failed' | null
  >(null);
  const names = Object.fromEntries(
    data.languages.map((language) => [language.code, language.englishName ?? language.code]),
  );
  const onlyDefault = data.languages.every((language) => language.isDefault);

  const reload = async () => {
    const result = await callApi<MarketLanguages>('GET', LANGUAGES_PATH);
    if (result.ok) setData(result.body);
    const covered = await callApi<TranslationCoverage>('GET', COVERAGE_PATH);
    if (covered.ok) setCoverage(covered.body);
  };

  // The history of every added language, newest first (the API reads one language at a time).
  async function openHistory() {
    setHistory('loading');
    const codes = data.languages.filter((language) => !language.isDefault).map((l) => l.code);
    const answers = await Promise.all(
      codes.map((code) => callApi<LanguageHistory>('GET', `${languagePath(code)}/history`)),
    );
    if (answers.some((answer) => !answer.ok)) {
      setHistory('failed');
      return;
    }
    const all = answers.flatMap((answer) => (answer.ok ? answer.body.entries : []));
    setHistory([...all].sort((a, b) => b.changedAt.localeCompare(a.changedAt)));
  }

  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() => void openHistory()}
            disabled={onlyDefault && history === null}
          >
            {t('history.button')}
          </Button>
          {canManage ? (
            <Button
              onClick={() => setAdding(true)}
              softDisabled={data.addable.length === 0}
              aria-describedby={data.addable.length === 0 ? 'languages-none-left' : undefined}
            >
              {t('add.button')}
            </Button>
          ) : null}
        </>
      }
    >
      {data.addable.length === 0 && canManage ? (
        <p id="languages-none-left" className="sr-only">
          {t('add.none-left')}
        </p>
      ) : null}
      <SettingsSection title={t('section')}>
        <div className="p-5">
          {onlyDefault ? (
            <p className="mb-4 rounded-lg border border-line p-4 text-sm text-fg-muted">
              {t('only-default')}
            </p>
          ) : null}
          <div className="relative overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-start text-sm max-sm:block sm:min-w-160">
              <caption className="sr-only">{t('title')}</caption>
              <thead className="bg-muted text-fg-muted max-sm:hidden">
                <tr>
                  <th scope="col" className="px-3 py-3 font-medium">
                    {t('col.language')}
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    {t('col.direction')}
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    {t('col.status')}
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    {t('col.coverage')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-row max-sm:block">
                {data.languages.map((language) => (
                  <LanguageRow
                    key={language.code}
                    language={language}
                    coverage={coverage?.languages.find((c) => c.language === language.code) ?? null}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </SettingsSection>
      {adding ? (
        <AddLanguageDialog
          addable={data.addable}
          csrfToken={csrfToken}
          onClose={() => setAdding(false)}
          onAdded={(added: MarketLanguage) => {
            setData((current) => ({
              ...current,
              languages: [...current.languages, added],
              addable: current.addable.filter((entry) => entry.code !== added.code),
            }));
          }}
          onRefused={() => void reload()}
        />
      ) : null}
      <Dialog
        open={history !== null}
        title={t('history.title')}
        onClose={() => setHistory(null)}
        actions={
          <Button variant="secondary" onClick={() => setHistory(null)}>
            {t('history.close')}
          </Button>
        }
      >
        {history === 'loading' ? (
          <p>{t('history.loading')}</p>
        ) : history === 'failed' ? (
          <p>{t('history.failed')}</p>
        ) : history === null ? null : (
          <HistoryList entries={history} names={names} showLanguage />
        )}
      </Dialog>
    </SettingsPage>
  );
}

function LanguageRow({
  language,
  coverage,
}: {
  readonly language: MarketLanguage;
  readonly coverage: LanguageCoverage | null;
}) {
  const t = useTranslations('languages');
  const english = language.englishName ?? language.code;
  return (
    <tr className="max-sm:block max-sm:space-y-1 max-sm:p-4">
      <td className="px-3 py-3 max-sm:block max-sm:p-0">
        <Link href={languageHref(language.code)} className="font-medium text-link hover:underline">
          {english}
          {language.isDefault ? <span className="sr-only"> ({t('default')})</span> : null}
        </Link>
        {language.nativeName === null || language.nativeName === english ? null : (
          <div className="text-fg-muted">
            <bdi lang={language.code}>{language.nativeName}</bdi>
          </div>
        )}
      </td>
      <td className="px-3 py-3 max-sm:block max-sm:p-0">
        {language.direction === null ? '—' : language.direction.toUpperCase()}
      </td>
      <td className="px-3 py-3 max-sm:block max-sm:p-0">
        <span className="inline-flex flex-wrap items-center gap-2">
          <LanguageStateBadge state={language.state} />
          {language.isDefault ? <span className="text-fg-muted">{t('default')}</span> : null}
        </span>
      </td>
      <td className="px-3 py-3 text-fg-muted max-sm:block max-sm:p-0">
        {coverage === null ? (
          <span aria-label={t('coverage-later')}>—</span>
        ) : (
          <span>{t('coverage-value', { percent: coverage.percent, total: coverage.total })}</span>
        )}
      </td>
    </tr>
  );
}
