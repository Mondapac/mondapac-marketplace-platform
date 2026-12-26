'use client';

import { SearchSelect } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { callApi } from '../api/client.ts';
import { useSelectLabels } from '../attributes/select-labels.ts';
import { useSearchOptions } from '../coupons/use-options.ts';
import { searchOf } from './list-types.ts';

/** A customer as the dropdown names them. */
export interface PickedCustomer {
  readonly accountId: string;
  readonly name: string;
}

interface FoundCustomer {
  readonly accountId: string;
  readonly email: string;
  readonly displayName: string | null;
}
const CHOICES = 20;

/**
 * Choose one customer by name or email, from the customer list of the API: only for an admin with
 * `customers.customers.view`. The words typed go in a request body, never in an address.
 */
export function CustomerSelect({
  value,
  error,
  disabled = false,
  csrfToken,
  onChange,
}: {
  readonly value: PickedCustomer | null;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  readonly csrfToken: string;
  readonly onChange: (customer: PickedCustomer | null) => void;
}) {
  const t = useTranslations('customer-select');
  const labels = useSelectLabels();
  const ask = useCallback(
    (text: string) => {
      // Shorter text than the list can search shows the newest customers.
      const q = searchOf(text);
      return callApi<{ readonly items: readonly FoundCustomer[] }>(
        'POST',
        'customers/admin/list',
        {
          view: 'all',
          ...(q === undefined ? {} : { q }),
          sort: 'joined',
          direction: 'desc',
          page: 1,
          pageSize: CHOICES,
        },
        csrfToken,
      );
    },
    [csrfToken],
  );
  const found = useSearchOptions(ask, (one: FoundCustomer) => {
    const name = one.displayName?.trim() ?? '';
    return name === ''
      ? { value: one.accountId, label: one.email }
      : { value: one.accountId, label: name, description: one.email };
  });
  return (
    <SearchSelect
      label={t('label')}
      placeholder={t('choose')}
      alwaysSearch
      required
      disabled={disabled}
      labels={labels}
      options={found.options}
      {...(found.optionsFor === undefined ? {} : { optionsFor: found.optionsFor })}
      loading={found.loading}
      loadError={found.failed ? t('failed') : undefined}
      onRetry={found.retry}
      onSearch={found.onSearch}
      error={error}
      value={value === null ? null : { value: value.accountId, label: value.name }}
      onChange={(option) =>
        onChange(option === null ? null : { accountId: option.value, name: option.label })
      }
    />
  );
}
