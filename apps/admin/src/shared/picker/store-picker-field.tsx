'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { callApi } from '../../api/client.ts';
import { SEARCH_MIN, SELLER_LIST_PATH, type SellerSuperRow } from '../../sellers/types.ts';
import { shortId } from '../short-id.ts';
import { PickerField, serverOf, type PickerFieldProps } from './picker-field.tsx';
import {
  LOOKUP_CHUNK,
  SEARCH_SIZE,
  useRowSource,
  type PageAnswer,
  type PickerCalls,
  type RowSource,
} from './picker-lookup.ts';

/** What the picker shows of a store. */
export type PickedStore = Pick<SellerSuperRow, 'sellerId' | 'storeName' | 'slug' | 'status'>;

/** The admin Sellers list as a picker reads it: a POST, so a search never sits in an address. */
export const storeReads = (csrfToken: string): PickerCalls<PickedStore> => ({
  idOf: (store) => store.sellerId,
  lookup: (ids) =>
    callApi<PageAnswer<PickedStore>>(
      'POST',
      SELLER_LIST_PATH,
      { ids: ids.join(','), pageSize: LOOKUP_CHUNK },
      csrfToken,
    ),
  search: (text) =>
    callApi<PageAnswer<PickedStore>>(
      'POST',
      SELLER_LIST_PATH,
      {
        view: 'all',
        sort: 'name',
        pageSize: SEARCH_SIZE,
        ...(text.length < SEARCH_MIN ? {} : { q: text }),
      },
      csrfToken,
    ),
});

/** Buyers do not see the store now. A status this admin may not see says nothing. */
export const storeNotShown = ({ status }: PickedStore): boolean =>
  status !== null && status !== 'hidden' && status !== 'approved';

/**
 * Stores an admin picks by name, each with its address and a note when buyers do not see it now.
 * It needs the Sellers list's own key. See {@link PickerField}.
 */
export function StorePickerField({
  csrfToken,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & { readonly csrfToken: string }) {
  return <StoreRowsPickerField {...field} rows={useRowSource(field.ids, storeReads(csrfToken))} />;
}

/** {@link StorePickerField} for a caller that holds the rows, to name the stores itself too. */
export function StoreRowsPickerField({
  rows,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & { readonly rows: RowSource<PickedStore> }) {
  const t = useTranslations('picker');
  const optionOf = (id: string, store = rows.rowOf(id)): SearchSelectOption => ({
    value: id,
    label: store?.storeName ?? t('store.unnamed', { id: shortId(id) }),
    ...(store?.slug == null ? {} : { description: store.slug }),
    ...((store === null ? rows.isMissing(id) : storeNotShown(store))
      ? { note: t('not-shown') }
      : {}),
  });
  return (
    <PickerField
      {...field}
      kind="store"
      source={{
        optionOf: (id) => optionOf(id),
        offered: rows.search.found.map((store) => optionOf(store.sellerId, store)),
        loading: rows.search.kind === 'loading',
        failed:
          rows.search.kind === 'failed'
            ? { text: t('search-failed'), onRetry: () => rows.onSearch(rows.search.query) }
            : undefined,
        server: serverOf(rows),
      }}
    />
  );
}
