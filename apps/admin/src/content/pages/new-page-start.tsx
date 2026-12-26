'use client';

import { Button, Dialog, IconButton, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  START_BLANK,
  START_COPY,
  arrangementStart,
  savedStart,
  type StartChoice,
} from './page-form.ts';
import type { PageLayoutSummary } from './page-types.ts';

/** The ready arrangements the API lists (storefront `ARRANGEMENTS`); the words are in the messages. */
export const ARRANGEMENT_KEYS = [
  'sale-campaign',
  'season-event',
  'brand-page',
  'information',
] as const;

/** A small drawing of each arrangement: header bars, columns and tinted bands, never a screenshot. */
function Thumb({ kind }: { readonly kind: string }) {
  const box = 'fill-current text-fg-muted opacity-40';
  const tint = 'fill-current text-fg-muted opacity-20';
  return (
    <svg
      viewBox="0 0 64 44"
      width="64"
      height="44"
      aria-hidden="true"
      focusable="false"
      className="shrink-0 rounded-sm border border-line bg-surface"
    >
      {kind === 'sale-campaign' ? (
        <>
          <rect x="3" y="3" width="58" height="11" rx="1" className={box} />
          <rect x="3" y="16" width="58" height="4" rx="1" className={tint} />
          <rect x="3" y="23" width="58" height="8" rx="1" className={box} />
          <rect x="0" y="33" width="64" height="11" className={tint} />
          <rect x="3" y="35" width="58" height="7" rx="1" className={box} />
        </>
      ) : kind === 'season-event' ? (
        <>
          <rect x="3" y="3" width="58" height="11" rx="1" className={box} />
          <rect x="3" y="17" width="37" height="12" rx="1" className={box} />
          <rect x="43" y="17" width="18" height="12" rx="1" className={box} />
          <rect x="0" y="31" width="64" height="13" className={tint} />
          <rect x="3" y="34" width="58" height="7" rx="1" className={box} />
        </>
      ) : kind === 'brand-page' ? (
        <>
          <rect x="3" y="3" width="58" height="9" rx="1" className={box} />
          <rect x="3" y="16" width="18" height="24" rx="1" className={box} />
          <rect x="24" y="16" width="37" height="24" rx="1" className={box} />
        </>
      ) : kind === 'information' ? (
        <>
          <rect x="16" y="5" width="32" height="4" rx="1" className={box} />
          <rect x="16" y="13" width="32" height="2" rx="1" className={tint} />
          <rect x="16" y="18" width="32" height="2" rx="1" className={tint} />
          <rect x="16" y="23" width="26" height="2" rx="1" className={tint} />
          <rect x="16" y="30" width="32" height="8" rx="1" className={box} />
        </>
      ) : kind === 'copy' ? (
        <>
          <rect x="14" y="8" width="26" height="30" rx="2" className={tint} />
          <rect x="24" y="6" width="26" height="30" rx="2" className={box} />
        </>
      ) : kind === 'saved' ? (
        <>
          <rect x="3" y="3" width="26" height="17" rx="1" className={box} />
          <rect x="35" y="3" width="26" height="17" rx="1" className={tint} />
          <rect x="3" y="24" width="58" height="17" rx="1" className={tint} />
        </>
      ) : (
        <rect
          x="4"
          y="4"
          width="56"
          height="36"
          rx="2"
          fill="none"
          stroke="currentColor"
          strokeDasharray="3 3"
          className="text-fg-muted"
        />
      )}
    </svg>
  );
}

interface Option {
  readonly value: StartChoice;
  readonly thumb: string;
  readonly name: string;
  readonly help: string;
  readonly layoutId?: string;
}

/**
 * "Start from": the ready arrangements, the layouts an admin saved, a copy of another page, or a
 * blank page of a template (page editor design v5 section 7, PR 3.1). One radio group; a copy asks
 * which page. Deleting a saved layout asks first and never touches the pages made from it.
 */
export function StartPicker({
  value,
  copyOf,
  arrangements,
  saved,
  copyable,
  canManageLayouts,
  error,
  copyError,
  onChange,
  onDeleteLayout,
}: {
  readonly value: StartChoice;
  readonly copyOf: string;
  /** The arrangement keys the API offers, in order. */
  readonly arrangements: readonly string[];
  readonly saved: readonly PageLayoutSummary[];
  readonly copyable: readonly {
    readonly id: string;
    readonly title: string;
    readonly path: string;
  }[];
  readonly canManageLayouts: boolean;
  readonly error: string | undefined;
  readonly copyError: string | undefined;
  readonly onChange: (start: StartChoice, copyOf: string) => void;
  readonly onDeleteLayout: (layout: PageLayoutSummary) => Promise<boolean>;
}) {
  const t = useTranslations('content.pages.new.start');
  const [deleting, setDeleting] = useState<PageLayoutSummary | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const options: Option[] = [
    ...arrangements.map((key) => ({
      value: arrangementStart(key),
      thumb: key,
      name: t(`arrangement.${key}.name`),
      help: t(`arrangement.${key}.help`),
    })),
    ...saved.map((layout) => ({
      value: savedStart(layout.id),
      thumb: 'saved',
      name: layout.name,
      help: t('saved-help', { modules: layout.moduleCount, sections: layout.sectionCount }),
      layoutId: layout.id,
    })),
    ...(copyable.length === 0
      ? []
      : [{ value: START_COPY, thumb: 'copy', name: t('copy.name'), help: t('copy.help') }]),
    { value: START_BLANK, thumb: 'blank', name: t('blank.name'), help: t('blank.help') },
  ];

  async function confirmDelete() {
    if (deleting === null) return;
    setPending(true);
    setFailed(false);
    const done = await onDeleteLayout(deleting);
    setPending(false);
    if (done) setDeleting(null);
    else setFailed(true);
  }

  return (
    <fieldset
      className="m-0 min-w-0 border-0 p-0 @container"
      aria-describedby={error === undefined ? undefined : 'start-error'}
    >
      <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{t('legend')}</legend>
      <div className="grid gap-3 @lg:grid-cols-2">
        {options.map((option) => (
          <div key={option.value} className="relative min-w-0">
            <label
              className={`flex h-full min-w-0 cursor-pointer items-start gap-3 rounded-md border border-line-input bg-surface p-3 has-checked:border-accent has-checked:bg-selected has-focus-visible:outline-2 has-focus-visible:outline-focus ${option.layoutId !== undefined && canManageLayouts ? 'pe-12' : ''}`}
            >
              <input
                type="radio"
                name="page-start"
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(option.value, copyOf)}
                className="mt-1 size-4 shrink-0 accent-accent"
              />
              <Thumb kind={option.thumb} />
              <span className="min-w-0">
                <span className="block text-sm font-medium wrap-anywhere text-fg">
                  <bdi>{option.name}</bdi>
                </span>
                <span className="block text-sm text-fg-muted">{option.help}</span>
              </span>
            </label>
            {option.layoutId !== undefined && canManageLayouts ? (
              <div className="absolute end-1 top-1">
                <IconButton
                  icon="trash"
                  label={t('delete-layout', { name: option.name })}
                  onClick={() => {
                    setFailed(false);
                    setDeleting(saved.find((layout) => layout.id === option.layoutId) ?? null);
                  }}
                />
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {error === undefined ? null : (
        <p id="start-error" role="alert" className="mt-1.5 text-sm text-critical-fg">
          {error}
        </p>
      )}
      {value === START_COPY ? (
        <div className="mt-3">
          <Select
            label={t('copy.pick')}
            value={copyOf}
            placeholder={t('copy.placeholder')}
            help={t('copy.keeps')}
            error={copyError}
            options={copyable.map((page) => ({
              value: page.id,
              label: `${page.title} (${page.path})`,
            }))}
            onChange={(event) => onChange(START_COPY, event.target.value)}
          />
        </div>
      ) : null}
      {deleting === null ? null : (
        <Dialog
          open
          title={t('delete-title', { name: deleting.name })}
          onClose={() => setDeleting(null)}
          actions={
            <>
              <Button variant="secondary" onClick={() => setDeleting(null)}>
                {t('delete-cancel')}
              </Button>
              <Button
                variant="destructive-solid"
                loading={pending}
                onClick={() => void confirmDelete()}
              >
                {t('delete-confirm')}
              </Button>
            </>
          }
        >
          <p>{t('delete-body')}</p>
          {failed ? (
            <p role="alert" className="mt-2 text-critical-fg">
              {t('delete-failed')}
            </p>
          ) : null}
        </Dialog>
      )}
    </fieldset>
  );
}
