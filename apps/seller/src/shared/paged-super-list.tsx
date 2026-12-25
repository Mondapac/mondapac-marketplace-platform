'use client';

import { PagedSuperList as KitPagedSuperList, type PagedListRuntime } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { callApi } from '../api/client.ts';

const runtime = {
  // The kit's own texts; a list names its section in its config (`ns`).
  // messages: sales-lists, load
  useTranslations,
  useLocale,
  callApi,
  savedFiltersPath: 'lists/seller/saved-filters',
} as unknown as PagedListRuntime;

/** The kit's paged super list with the seller panel's translations, locale and relay call. */
export function PagedSuperList<Row>(
  props: Omit<ComponentProps<typeof KitPagedSuperList<Row>>, 'runtime'>,
) {
  return <KitPagedSuperList<Row> {...props} runtime={runtime} />;
}
