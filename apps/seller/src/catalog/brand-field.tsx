'use client';

import { FieldStatus, SuggestField, type SuggestOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';

/** The brand picker's answer (`GET catalog/seller/brand-picker`, brands v2 phase 4). */
export interface BrandPickAnswer {
  readonly items: readonly {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly matchedAlias: string | null;
  }[];
  readonly match: { readonly id: string; readonly name: string } | null;
}

const DEBOUNCE_MS = 250;

/**
 * The Core Brand field of the product form (brands v2 phase 4): a searchable list of the active
 * brands (other spellings find them too) that still takes any text. Under the field the seller sees
 * whether the text is linked to a brand of the list when the product is published, or kept as
 * typed for the team to link later (the admin Unlinked names page).
 */
export function BrandField({
  name,
  label,
  value,
  onChange,
  error,
  optionalLabel,
  maxLength,
}: {
  readonly name: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error?: string | undefined;
  readonly optionalLabel?: string;
  readonly maxLength?: number;
}) {
  const t = useTranslations('catalog.edit.brand');
  const [options, setOptions] = useState<readonly SuggestOption[]>([]);
  const [match, setMatch] = useState<BrandPickAnswer['match'] | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(0);

  function search(text: string, wait = DEBOUNCE_MS) {
    if (timer.current !== null) clearTimeout(timer.current);
    const ticket = ++latest.current;
    setLoading(true);
    timer.current = setTimeout(() => {
      const query = new URLSearchParams();
      if (text.trim() !== '') query.set('search', text.trim().slice(0, 120));
      const path = `catalog/seller/brand-picker${query.size === 0 ? '' : `?${query.toString()}`}`;
      void callApi<BrandPickAnswer>('GET', path).then((result) => {
        if (ticket !== latest.current) return;
        setLoading(false);
        if (!result.ok) {
          setOptions([]);
          setMatch(undefined);
          return;
        }
        setOptions(
          result.body.items.map((item) => ({
            value: item.name,
            label: item.name,
            ...(item.matchedAlias === null
              ? {}
              : { description: t('alias', { alias: item.matchedAlias }) }),
          })),
        );
        setMatch(text.trim() === '' ? null : result.body.match);
      });
    }, wait);
  }

  // The status of the stored text when the form opens.
  useEffect(() => {
    if (value.trim() !== '') search(value, 0);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
    // Only on open: later reads follow the typing.
  }, []);

  const typed = value.trim();
  let status = null;
  if (typed !== '' && match !== undefined) {
    status =
      match === null ? (
        <FieldStatus tone="info">{t('unlinked')}</FieldStatus>
      ) : match.name === typed ? (
        <FieldStatus tone="success">{t('linked', { name: match.name })}</FieldStatus>
      ) : (
        <FieldStatus tone="success">{t('will-link', { name: match.name })}</FieldStatus>
      );
  }

  return (
    <SuggestField
      name={name}
      label={label}
      value={value}
      onChange={(text) => {
        onChange(text);
        // The line under the field waits for the answer for the new text.
        setMatch(undefined);
      }}
      onSearch={(text) => search(text)}
      onPick={(option) => {
        setMatch(undefined);
        search(option.value, 0);
      }}
      options={options}
      loading={loading}
      listLabel={t('list')}
      loadingLabel={t('loading')}
      help={t('help')}
      error={error}
      status={status}
      {...(optionalLabel === undefined ? {} : { optionalLabel })}
      {...(maxLength === undefined ? {} : { maxLength })}
    />
  );
}
