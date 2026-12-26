'use client';

import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AUTOCOMPLETE, canFill, filled } from './address-lookup.ts';
import { AddressSearch } from './address-search.tsx';
import type { FormDescriptors } from './types.ts';

export type AddressValues = Record<string, string>;

/**
 * One address: the search, where there is one, and the Market's address fields. The fields of an
 * empty address wait behind "Enter the address myself" until one is picked, a save is tried or the
 * seller opens them; typing by hand always works.
 */
export function AddressFields({
  format,
  prefix,
  values,
  onChange,
  errorOf,
  searchLabel,
  tried,
  onBusy,
}: {
  readonly format: FormDescriptors['address'];
  /** The path of the address in the API: `address` or `registeredAddress`. */
  readonly prefix: string;
  readonly values: AddressValues;
  /** The new values, and which fields they changed. */
  readonly onChange: (next: AddressValues, keys: readonly string[]) => void;
  readonly errorOf: (key: string) => string | undefined;
  /** The label of the search; null: the panel has no search here. */
  readonly searchLabel: string | null;
  /** A save was tried: what is missing has to show. */
  readonly tried: boolean;
  readonly onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations();
  const { fields, regionField, regions } = format;
  const searches = searchLabel !== null && canFill(format);
  const [opened, setOpened] = useState(() => fields.some(({ key }) => values[key]));
  const open = opened || tried || !searches;
  const box = useRef<HTMLDivElement>(null);
  const [byHand, setByHand] = useState(false);
  // The first field takes the focus of the button that opened it.
  useEffect(() => {
    if (byHand) box.current?.querySelector<HTMLElement>('input, select')?.focus();
  }, [byHand]);

  function label(key: string, fallback: string): string {
    // The Market configuration names the text.
    // messages: sellers.address
    return t.has(key) ? t(key) : fallback;
  }
  const change = (key: string, value: string) => onChange({ ...values, [key]: value }, [key]);

  return (
    <>
      {searches ? (
        <AddressSearch
          label={searchLabel}
          onBusy={onBusy}
          onPicked={(found) => {
            setOpened(true);
            if (found === null) return;
            onChange(
              filled(format, values, found),
              fields.map((field) => field.key),
            );
          }}
        />
      ) : null}
      {open ? (
        <div ref={box} className="flex flex-col gap-4">
          {fields.map((field) => {
            const common = {
              name: `${prefix}.${field.key}`,
              label: label(field.labelKey, field.key),
              error: errorOf(field.key),
              value: values[field.key] ?? '',
              maxLength: field.maxLength,
              autoComplete: AUTOCOMPLETE[field.key] ?? 'off',
            };
            if (field.key === regionField) {
              return (
                <Select
                  key={field.key}
                  name={common.name}
                  label={common.label}
                  error={common.error}
                  value={common.value}
                  placeholder={t('sellers.address.choose-region')}
                  options={regions.map((value) => ({ value, label: value }))}
                  autoComplete={common.autoComplete}
                  onChange={(event) => change(field.key, event.target.value)}
                />
              );
            }
            return (
              <TextField
                key={field.key}
                {...common}
                optionalLabel={field.required ? undefined : t('sellers.optional')}
                onChange={(event) => change(field.key, event.target.value)}
              />
            );
          })}
        </div>
      ) : (
        <button
          type="button"
          className="min-h-(--mp-size-control-sm) self-start font-medium text-link underline-offset-2 hover:underline"
          onClick={() => {
            setOpened(true);
            setByHand(true);
          }}
        >
          {t('sellers.address.search.by-hand')}
        </button>
      )}
    </>
  );
}
