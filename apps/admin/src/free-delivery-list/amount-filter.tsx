'use client';

import { TextField, type ListFilterControl } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { decimalOf } from '../promotions-settings/form.ts';
import { parseAmount } from '../wallet/money.ts';

/** An amount in the filter panel: typed in the Market currency, held in minor units. */
export function AmountFilter({
  label,
  value,
  onChange,
  currency,
}: ListFilterControl & { readonly currency: string }) {
  const t = useTranslations('free-delivery-list.page');
  const [typed, setTyped] = useState(value === '' ? '' : decimalOf(value, currency));
  const wrong = typed.trim() !== '' && !parseAmount(typed, currency).ok;
  return (
    <TextField
      label={label}
      inputMode="decimal"
      autoComplete="off"
      prefix={currency}
      value={typed}
      error={wrong ? t('invalid') : undefined}
      onChange={(event) => {
        setTyped(event.target.value);
        const parsed = parseAmount(event.target.value, currency);
        onChange(parsed.ok ? parsed.minor : '', !parsed.ok && event.target.value.trim() !== '');
      }}
    />
  );
}
