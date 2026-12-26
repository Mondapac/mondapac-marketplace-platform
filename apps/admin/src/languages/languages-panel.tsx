'use client';

import { Banner, Button, Dialog, Select, SettingsPage, SettingsSection, toast } from '@mondapac/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import { AddLanguageDialog } from './add-language-dialog.tsx';
import { HistoryList } from './history-list.tsx';
import { SurfaceCell } from './surface-cell.tsx';
import { TranslatorsSection } from './translators-section.tsx';
import {
  historyPath,
  LANGUAGE_SURFACES,
  LANGUAGE_SURFACES_PATH,
  LANGUAGES_PATH,
  languageHref,
  PANEL_DEFAULT_LANGUAGE,
  type LanguageHistory,
  type LanguageHistoryEntry,
  type LanguageSurface,
  type LanguageSurfaces,
  type MarketLanguage,
  type MarketLanguages,
  type TranslatorPerson,
  type TranslatorScopes,
} from './types.ts';

/**
 * Settings › Languages: the Market's languages, one row each (always under 50 rows), with their
 * state on the site, the seller panel and the admin panel; and who may translate what.
 */
export function LanguagesPanel({
  initial,
  initialSurfaces = null,
  translators = null,
  csrfToken,
  canManage,
}: {
  readonly initial: MarketLanguages;
  /** The state of every added language on the three surfaces; null when it could not be read. */
  readonly initialSurfaces?: LanguageSurfaces | null;
  /** The Translators card; null for an admin who may not manage languages. */
  readonly translators?: {
    readonly scopes: TranslatorScopes | null;
    /** The admin accounts; null when they could not be read or may not be seen. */
    readonly people: readonly TranslatorPerson[] | null;
    readonly ownAccountId: string;
  } | null;
  readonly csrfToken: string;
  readonly canManage: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('languages');
  const [data, setData] = useState(initial);
  const [surfaces, setSurfaces] = useState(initialSurfaces);
  const [reading, setReading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [historyOf, setHistoryOf] = useState<LanguageSurface>('site');
  const [history, setHistory] = useState<
    readonly LanguageHistoryEntry[] | 'loading' | 'failed' | null
  >(null);
  // The last asked history: a slow answer for another surface, or after Close, is dropped.
  const historyRead = useRef(0);
  const names = Object.fromEntries(
    data.languages.map((language) => [language.code, languageLabel(language, locale)]),
  );
  const onlyDefault = data.languages.every((language) => language.isDefault);

  // Answers whether the read worked, so that Try again can say when it did not.
  const readSurfaces = async (): Promise<boolean> => {
    const result = await callApi<LanguageSurfaces>('GET', LANGUAGE_SURFACES_PATH);
    if (result.ok) setSurfaces(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    return result.ok;
  };
  const reload = async () => {
    const result = await callApi<MarketLanguages>('GET', LANGUAGES_PATH);
    if (result.ok) setData(result.body);
    await readSurfaces();
  };

  // The history of every added language on one surface, newest first (the API reads one language
  // at a time). English has no history on a panel.
  async function openHistory(surface: LanguageSurface) {
    const read = (historyRead.current += 1);
    setHistoryOf(surface);
    setHistory('loading');
    const codes = data.languages
      .filter((language) => !language.isDefault)
      .map((language) => language.code)
      .filter((code) => surface === 'site' || code !== PANEL_DEFAULT_LANGUAGE);
    const answers = await Promise.all(
      codes.map((code) => callApi<LanguageHistory>('GET', historyPath(code, surface))),
    );
    if (read !== historyRead.current) return;
    if (answers.some((answer) => !answer.ok)) {
      setHistory('failed');
      return;
    }
    const all = answers.flatMap((answer) => (answer.ok ? answer.body.entries : []));
    setHistory([...all].sort((a, b) => b.changedAt.localeCompare(a.changedAt)));
  }
  function closeHistory() {
    historyRead.current += 1;
    setHistory(null);
  }

  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() => void openHistory('site')}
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
          ) : surfaces === null ? (
            <div className="mb-4 flex flex-col items-start gap-3">
              <Banner tone="attention">{t('surfaces-failed')}</Banner>
              <Button
                variant="secondary"
                loading={reading}
                onClick={() => {
                  setReading(true);
                  void readSurfaces()
                    .then((done) => {
                      if (!done) toast.error(t('error.unavailable'));
                    })
                    .finally(() => setReading(false));
                }}
              >
                {t('gate.retry')}
              </Button>
            </div>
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
                  {LANGUAGE_SURFACES.map((surface) => (
                    <th key={surface} scope="col" className="px-3 py-3 font-medium">
                      {t(`surface.${surface}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-row max-sm:block">
                {data.languages.map((language) => (
                  <LanguageRow key={language.code} language={language} surfaces={surfaces} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </SettingsSection>
      {translators === null ? null : (
        <TranslatorsSection
          initial={translators.scopes}
          people={translators.people}
          ownAccountId={translators.ownAccountId}
          languages={data.languages.filter((language) => !language.isDefault)}
          csrfToken={csrfToken}
        />
      )}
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
            void readSurfaces();
          }}
          onRefused={() => void reload()}
        />
      ) : null}
      <Dialog
        open={history !== null}
        title={t('history.title')}
        onClose={closeHistory}
        actions={
          <Button variant="secondary" onClick={closeHistory}>
            {t('history.close')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Select
            label={t('surface.label')}
            value={historyOf}
            onChange={(event) => void openHistory(event.target.value as LanguageSurface)}
            options={LANGUAGE_SURFACES.map((surface) => ({
              value: surface,
              label: t(`surface.${surface}`),
            }))}
          />
          {history === 'loading' ? (
            <p role="status">{t('history.loading')}</p>
          ) : history === 'failed' ? (
            <p role="alert">{t('history.failed')}</p>
          ) : history === null ? null : (
            <HistoryList entries={history} names={names} showLanguage />
          )}
        </div>
      </Dialog>
    </SettingsPage>
  );
}

function LanguageRow({
  language,
  surfaces,
}: {
  readonly language: MarketLanguage;
  readonly surfaces: LanguageSurfaces | null;
}) {
  const t = useTranslations('languages');
  const locale = useLocale();
  const name = languageLabel(language, locale);
  const states = surfaces?.languages.find((row) => row.code === language.code)?.surfaces ?? [];
  return (
    <tr className="max-sm:block max-sm:space-y-2 max-sm:p-4">
      <td className="px-3 py-3 max-sm:block max-sm:p-0">
        <Link
          href={languageHref(language.code)}
          className="inline-flex items-center font-medium text-link hover:underline max-lg:min-h-11"
        >
          {name}
        </Link>
        {language.nativeName === null || language.nativeName === name ? null : (
          <div className="text-fg-muted">
            <bdi lang={language.code}>{language.nativeName}</bdi>
          </div>
        )}
      </td>
      <td className="px-3 py-3 max-sm:block max-sm:p-0">
        {language.direction === null ? '—' : t(`direction.${language.direction}`)}
      </td>
      {LANGUAGE_SURFACES.map((surface) => (
        <td key={surface} className="px-3 py-3 max-sm:block max-sm:p-0">
          {surface !== 'site' && language.isDefault && language.code !== PANEL_DEFAULT_LANGUAGE ? (
            // The panels of a Market whose default is not English start in English all the same.
            <span className="inline-flex flex-wrap items-center gap-2 text-fg-muted">
              <span className="sm:sr-only">{t(`surface.${surface}`)}</span>
              {t('not-on-panels')}
            </span>
          ) : (
            <SurfaceCell
              code={language.code}
              name={name}
              surface={surface}
              state={states.find((state) => state.surface === surface) ?? null}
              isDefault={
                surface === 'site' ? language.isDefault : language.code === PANEL_DEFAULT_LANGUAGE
              }
            />
          )}
        </td>
      ))}
    </tr>
  );
}
