'use client';

import { Badge, Button, CARD_TABLE, Icon, LoadError, SearchField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { When } from '../shared/when.tsx';
import { textField } from './brand-form.ts';
import type { BrandTabProps } from './brand-page-fields.ts';
import {
  TEXT_TONE,
  draftOf,
  englishNameOf,
  textStatus,
  type LanguageRow,
  type SavedSource,
} from './brand-texts.ts';
import { BrandTextEditor } from './brand-text-editor.tsx';
import type { BrandText } from './types.ts';
import { partsText } from '../shared/intl.ts';

type Filter = 'missing' | 'needs-update';

/**
 * The Translations tab of the brand page: the short description in every language of Settings ›
 * Languages, as one table (a stack of cards on a phone). The source language comes first; every
 * other one is Translated, Missing or Needs update (the source text changed since). Edit opens the
 * text beside the source text; it is saved with the page. A turned-off language is in a closed
 * group and its text is only read. When the languages cannot be loaded, the tab says so and shows
 * the stored texts by language code, only to read.
 */
export function BrandTranslationsTab({
  form,
  set,
  errorOf,
  editable,
  rows,
  languagesFailed,
  languagesLoading,
  onRetryLanguages,
  stored,
  source,
  sourceChangedAt,
  zone,
  editing,
  onEditing,
  onType,
  onConfirm,
  staleCount,
  dirty,
  saving,
  saveLabel,
  onDiscard,
}: BrandTabProps & {
  readonly rows: readonly LanguageRow[];
  readonly languagesFailed: boolean;
  readonly languagesLoading: boolean;
  readonly onRetryLanguages: () => void;
  readonly stored: readonly BrandText[];
  readonly source: SavedSource | null;
  readonly sourceChangedAt: string | null;
  readonly zone: string;
  /** The language whose editor is open; the page opens it too (a mistake, Ready for the site). */
  readonly editing: string | null;
  readonly onEditing: (code: string | null) => void;
  readonly onType: (code: string, summary: string) => void;
  readonly onConfirm: (code: string) => void;
  /** How many translations need an update because of the unsaved change of the source text. */
  readonly staleCount: number;
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly saveLabel: string;
  readonly onDiscard: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('brands.page.translations');
  const tr = useTranslations();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter | null>(null);
  const [showOff, setShowOff] = useState(false);

  const nameOf = (row: LanguageRow) => (row.name === '' ? t('source-text') : englishNameOf(row));
  const statusOf = (row: LanguageRow) => textStatus(form, row.code, source, stored);
  const canEdit = (row: LanguageRow) => editable && (row.isSource || row.writable);
  const on = rows.filter((row) => !row.turnedOff);
  const off = rows.filter((row) => row.turnedOff);
  const targets = on.filter((row) => !row.isSource);
  const counts = {
    missing: targets.filter((row) => statusOf(row) === 'missing').length,
    'needs-update': targets.filter((row) => statusOf(row) === 'needs-update').length,
  };
  const wanted = search.trim().toLocaleLowerCase('en');
  const matches = (row: LanguageRow) =>
    wanted === '' ||
    [row.name, row.englishName ?? '', row.code].some((text) =>
      text.toLocaleLowerCase('en').includes(wanted),
    );
  const shown = on.filter(
    (row) => matches(row) && (filter === null || (!row.isSource && statusOf(row) === filter)),
  );
  const open = rows.find((row) => row.code === editing) ?? null;

  // The next language with no text after the open one, round to the start.
  const at = targets.findIndex((row) => row.code === editing);
  const nextMissing =
    [...targets.slice(at + 1), ...targets.slice(0, Math.max(at, 0))].find(
      (row) => canEdit(row) && statusOf(row) === 'missing',
    ) ?? null;

  const languageRow = (row: LanguageRow) => {
    const text = (row.isSource ? form.summary : draftOf(form, row.code).summary).trim();
    const status = statusOf(row);
    const changedAt = row.isSource
      ? sourceChangedAt
      : (stored.find((each) => each.locale === row.code)?.updatedAt ?? null);
    const notes = [
      ...(row.englishName === null ? [] : [row.englishName]),
      ...(row.isDefault ? [t('default')] : []),
      ...(row.isDraft ? [t('draft-language')] : []),
    ];
    const invalid = errorOf(row.isSource ? 'summary' : textField(row.code)) !== undefined;
    const action = !canEdit(row) ? 'view' : text === '' ? 'add' : 'edit';
    return (
      <tr key={row.code} className={CARD_TABLE.row}>
        <th scope="row" className={`${CARD_TABLE.cell} text-start font-normal`}>
          <span dir="auto" lang={row.code || undefined} className="font-semibold text-fg">
            {row.name === '' ? t('source-text') : row.name}
          </span>
          {notes.length === 0 ? null : (
            <span className="block text-sm text-fg-muted">{partsText(notes, pageLocale)}</span>
          )}
        </th>
        <td className={`${CARD_TABLE.cell} max-lg:col-span-full max-lg:row-start-2`}>
          {text === '' ? (
            <span className="text-fg-muted max-lg:sr-only">{t('no-text')}</span>
          ) : (
            <span
              dir={row.direction}
              lang={row.code || undefined}
              className="line-clamp-2 wrap-anywhere"
            >
              {text}
            </span>
          )}
          {invalid ? (
            <span className="block text-sm text-critical-fg">{t('has-mistake')}</span>
          ) : null}
        </td>
        <td className={CARD_TABLE.corner}>
          {row.isSource ? (
            <Badge tone="neutral">{t('status.source')}</Badge>
          ) : (
            <Badge tone={TEXT_TONE[status]}>{t(`status.${status}`)}</Badge>
          )}
        </td>
        <td className="px-4 py-3 align-top max-lg:hidden">
          <When iso={changedAt} missing="—" zone={zone} />
        </td>
        <td className={CARD_TABLE.actions}>
          {action === 'view' && text === '' ? null : (
            <Button
              variant="secondary"
              size="sm"
              className="max-lg:min-h-11"
              aria-label={t(`${action}-name`, { language: nameOf(row) })}
              onClick={() => onEditing(row.code)}
            >
              {t(action)}
            </Button>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {languagesFailed ? (
        <LoadError
          className=""
          title={t('languages-failed')}
          message={t('languages-failed-help')}
          retryLabel={languagesLoading ? t('languages-loading') : tr('load.retry')}
          onRetry={onRetryLanguages}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            className="max-sm:basis-full sm:flex-1"
            label={t('search')}
            placeholder={t('search')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            // The field is inside the page's form: Enter must not save the page.
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
          <div role="group" aria-label={t('filters')} className="flex flex-wrap gap-2">
            {(['missing', 'needs-update'] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(filter === id ? null : id)}
                className={`inline-flex min-h-11 items-center rounded-full border px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-focus sm:min-h-8 ${
                  filter === id
                    ? 'border-accent bg-muted font-medium text-fg'
                    : 'border-line-control text-fg-secondary hover:bg-muted'
                }`}
              >
                {t('filter-count', { status: t(`status.${id}`), count: counts[id] })}
              </button>
            ))}
          </div>
        </div>
      )}
      {staleCount === 0 ? null : (
        <p role="status" className="m-0 text-sm text-attention-fg">
          {t('will-need-update', { count: staleCount })}
        </p>
      )}
      <div className="overflow-x-auto rounded-md border border-line">
        <table className={CARD_TABLE.table} aria-label={t('table')}>
          <thead className={CARD_TABLE.head}>
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('col.language')}
              </th>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('col.text')}
              </th>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('col.status')}
              </th>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('col.changed')}
              </th>
              <th scope="col" className={CARD_TABLE.actionsHead}>
                <span className="sr-only">{t('col.action')}</span>
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {shown.map(languageRow)}
            {shown.length > 0 ? null : (
              <tr className="max-lg:block">
                <td colSpan={5} className="px-4 py-3 text-fg-muted max-lg:block">
                  {t('no-match')}
                </td>
              </tr>
            )}
          </tbody>
          {off.length === 0 ? null : (
            <tbody className={`${CARD_TABLE.body} border-t border-line-row`}>
              <tr className="max-lg:block">
                <td colSpan={5} className="px-2 py-1 max-lg:block">
                  <button
                    type="button"
                    aria-expanded={showOff}
                    onClick={() => setShowOff(!showOff)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm text-fg-secondary hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <Icon name={showOff ? 'chevron-down' : 'chevron-right'} />
                    {t('turned-off', { count: off.length })}
                  </button>
                </td>
              </tr>
              {showOff ? off.map(languageRow) : null}
            </tbody>
          )}
        </table>
      </div>
      {languagesFailed ? null : <p className="m-0 text-sm text-fg-muted">{t('help')}</p>}
      {open === null ? null : (
        <BrandTextEditor
          row={open}
          sourceRow={rows.find((row) => row.isSource) ?? null}
          form={form}
          status={open.isSource ? null : statusOf(open)}
          source={source}
          sourceChangedAt={sourceChangedAt}
          staleCount={staleCount}
          zone={zone}
          editable={canEdit(open)}
          error={errorOf(open.isSource ? 'summary' : textField(open.code))}
          hasNextMissing={nextMissing !== null}
          dirty={dirty}
          saving={saving}
          saveLabel={saveLabel}
          onType={(summary) =>
            open.isSource ? set('summary', summary) : onType(open.code, summary)
          }
          onConfirm={() => onConfirm(open.code)}
          onClose={() => onEditing(null)}
          onNextMissing={() => onEditing(nextMissing?.code ?? null)}
          onDiscard={onDiscard}
        />
      )}
    </div>
  );
}
