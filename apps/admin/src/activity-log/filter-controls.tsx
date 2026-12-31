'use client';

import {
  SearchSelect,
  Select,
  TextField,
  type ListFilterControl,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSelectLabels } from '../attributes/select-labels.ts';
import { DATE_PRESETS, isDatePreset } from '../sales/date-presets.ts';
import { storeReads } from '../shared/picker/store-picker-field.tsx';
import { useRowSource } from '../shared/picker/picker-lookup.ts';
import { daysOf } from './address.ts';

const OWN_DAYS = 'days';

/** A preset ("Last 7 days") or two days of the admin's own clock, both included. */
export function WhenControl({ label, value, onChange }: ListFilterControl) {
  const t = useTranslations('activity-log.when');
  const tp = useTranslations('sales-lists.date-preset');
  const start = daysOf(value);
  const [own, setOwn] = useState(start !== null);
  const [days, setDays] = useState({ from: start?.from ?? '', to: start?.to ?? '' });
  const turned = days.from !== '' && days.to !== '' && days.to < days.from;
  const change = (next: { from: string; to: string }) => {
    setDays(next);
    const text = `${next.from}..${next.to}`;
    const valid = daysOf(text) !== null;
    onChange(valid ? text : '', !valid);
  };
  return (
    <div className="flex flex-col gap-2">
      <Select
        label={label}
        value={own ? OWN_DAYS : isDatePreset(value) ? value : ''}
        placeholder={t('placeholder')}
        options={[
          ...DATE_PRESETS.map((preset) => ({ value: preset, label: tp(preset) })),
          { value: OWN_DAYS, label: t('days') },
        ]}
        onChange={(event) => {
          const chosen = event.target.value;
          setOwn(chosen === OWN_DAYS);
          if (chosen === OWN_DAYS) change(days);
          else onChange(chosen);
        }}
      />
      {own
        ? // The panel hides the labels of its fields: these two are told apart by what stands before them.
          (['from', 'to'] as const).map((side) => (
            <div key={side} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="flex h-(--mp-size-control) w-10 shrink-0 items-center text-sm text-fg-muted"
              >
                {t(side)}
              </span>
              <div className="min-w-0 flex-1">
                <TextField
                  type="date"
                  label={t(side)}
                  value={days[side]}
                  error={side === 'to' && turned ? t('turned') : undefined}
                  onChange={(event) => change({ ...days, [side]: event.target.value })}
                />
              </div>
            </div>
          ))
        : null}
    </div>
  );
}

/** One of a list that is long enough to be searched: an action, a type of record, a person. */
export function ChoiceControl({
  control: { label, value, onChange },
  options,
}: {
  readonly control: ListFilterControl;
  readonly options: readonly SearchSelectOption[];
}) {
  const labels = useSelectLabels();
  const t = useTranslations('activity-log.list');
  return (
    <SearchSelect
      label={label}
      hideLabel
      placeholder={t('choose')}
      labels={labels}
      options={options}
      value={options.find((option) => option.value === value) ?? null}
      onChange={(option) => onChange(option?.value ?? '')}
    />
  );
}

/** A shop, searched by name in the Sellers list. */
export function SellerControl({
  control: { label, value, onChange },
  csrfToken,
  nameOf,
}: {
  readonly control: ListFilterControl;
  readonly csrfToken: string;
  readonly nameOf: (id: string) => string;
}) {
  const labels = useSelectLabels();
  const t = useTranslations('picker');
  const tl = useTranslations('activity-log.list');
  const { search, onSearch } = useRowSource(value === '' ? [] : [value], storeReads(csrfToken));
  const options = search.found.map((store) => ({
    value: store.sellerId,
    label: store.storeName ?? nameOf(store.sellerId),
    ...(store.slug == null ? {} : { description: store.slug }),
  }));
  return (
    <SearchSelect
      label={label}
      hideLabel
      placeholder={tl('choose')}
      alwaysSearch
      labels={labels}
      options={options}
      optionsFor={search.answers}
      onSearch={onSearch}
      loading={search.kind === 'loading'}
      loadError={search.kind === 'failed' ? t('search-failed') : undefined}
      onRetry={() => onSearch(search.query)}
      value={value === '' ? null : { value, label: nameOf(value) }}
      onChange={(option) => onChange(option?.value ?? '')}
    />
  );
}

/** A pasted id; what cannot be one stays in the panel and says so. */
export function IdControl({
  control: { label, value, onChange },
  accepts,
  error,
}: {
  readonly control: ListFilterControl;
  readonly accepts: (text: string) => boolean;
  readonly error: string;
}) {
  const [typed, setTyped] = useState(value);
  const text = typed.trim();
  const wrong = text !== '' && !accepts(text);
  return (
    <TextField
      label={label}
      value={typed}
      maxLength={128}
      error={wrong ? error : undefined}
      onChange={(event) => {
        const next = event.target.value;
        setTyped(next);
        const id = next.trim();
        onChange(accepts(id) ? id : '', id !== '' && !accepts(id));
      }}
    />
  );
}
