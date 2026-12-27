'use client';

import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { AUTOCOMPLETE, canFill, filled, unitKey } from './address-lookup.ts';
import { AddressSearch } from './address-search.tsx';
import type { FormDescriptors } from './types.ts';

type AddressFormat = FormDescriptors['address'];

export type AddressValues = Record<string, string>;

const ROW = 'col-span-2 md:col-span-6';

/**
 * How wide the field at `index` is: about as long as its answer. The Market lists the fields, so the
 * width follows what a field is for, never its place in one country's address: a unit line stands
 * beside its street, the short ones share a row.
 */
function widthOf({ fields, regionField, postcodeField }: AddressFormat, index: number): string {
  const kind = (at: number) => AUTOCOMPLETE[fields[at]?.key ?? ''];
  if (kind(index) === 'address-line1') {
    return kind(index + 1) === 'address-line2' ? 'col-span-2 md:col-span-4' : ROW;
  }
  if (kind(index) === 'address-line2') {
    return kind(index - 1) === 'address-line1' ? 'col-span-2' : ROW;
  }
  const key = fields[index]?.key;
  const short = key === postcodeField || key === regionField;
  // On the narrowest phones half a row cuts the text of a select off.
  return short ? 'col-span-2 min-[22.5rem]:col-span-1 md:col-span-2' : 'col-span-2';
}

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
  search,
  tried,
}: {
  readonly format: AddressFormat;
  /** The path of the address in the API: `address` or `registeredAddress`. */
  readonly prefix: string;
  readonly values: AddressValues;
  /** The new values, and which fields they changed. */
  readonly onChange: (next: AddressValues, keys: readonly string[]) => void;
  readonly errorOf: (key: string) => string | undefined;
  /** The search of this address; null: the panel has none. */
  readonly search: {
    readonly label: string;
    readonly byHandLabel: string;
    readonly csrfToken: string;
    readonly held: number;
    readonly onBusy: (busy: boolean) => void;
    readonly onUnpicked: (unpicked: boolean) => void;
  } | null;
  /** A save was tried: what is missing has to show. */
  readonly tried: boolean;
}) {
  const t = useTranslations();
  const { fields, regionField, regions } = format;
  const finder = canFill(format) ? search : null;
  const [opened, setOpened] = useState(() => fields.some(({ key }) => values[key]));
  const open = opened || tried || finder === null;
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
  // A picked address arrives later: what was typed meanwhile stays.
  const latest = useRef(values);
  useEffect(() => {
    latest.current = values;
  }, [values]);
  const [edits, setEdits] = useState(0);
  const change = (key: string, value: string) => {
    onChange({ ...values, [key]: value }, [key]);
    // A unit says nothing about the street that was searched for.
    if (key === unitKey(format)) return;
    finder?.onUnpicked(false);
    setEdits((before) => before + 1);
  };

  return (
    <>
      {finder ? (
        <AddressSearch
          label={finder.label}
          csrfToken={finder.csrfToken}
          edits={edits}
          held={finder.held}
          onBusy={finder.onBusy}
          onUnpicked={finder.onUnpicked}
          onPicked={(found) => {
            setOpened(true);
            const unit = latest.current[unitKey(format) ?? '']?.trim() ?? '';
            if (found === null) return unit;
            onChange(
              filled(format, latest.current, found),
              fields.map((field) => field.key),
            );
            return unit;
          }}
        />
      ) : null}
      {open ? (
        <div ref={box} className="grid grid-cols-2 items-start gap-x-5 gap-y-4 md:grid-cols-6">
          {fields.map((field, index) => {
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
                <div key={field.key} className={widthOf(format, index)}>
                  <Select
                    name={common.name}
                    label={common.label}
                    error={common.error}
                    value={common.value}
                    placeholder={t('sellers.address.choose-region')}
                    options={regions.map((value) => ({ value, label: value }))}
                    autoComplete={common.autoComplete}
                    onChange={(event) => change(field.key, event.target.value)}
                  />
                </div>
              );
            }
            return (
              <div key={field.key} className={widthOf(format, index)}>
                <TextField
                  {...common}
                  optionalLabel={field.required ? undefined : t('sellers.optional')}
                  onChange={(event) => change(field.key, event.target.value)}
                />
              </div>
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
          {finder?.byHandLabel}
        </button>
      )}
    </>
  );
}
