'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { callApi } from '../../api/client.ts';
import type { SellerSuperRow } from '../../sellers/types.ts';
import { shortId } from '../short-id.ts';
import { PickerField, type PickerFieldProps } from './picker-field.tsx';
import { SEARCH_SIZE, useRowSearch, type PageAnswer, type RowReads } from './picker-lookup.ts';

type PickedSeller = Pick<SellerSuperRow, 'sellerId' | 'storeName'>;

/** The sellers list takes a search of two characters or more; a shorter one offers the first rows. */
const SEARCH_MIN = 2;

/** The list is read with a POST (the search text stays out of the URL), so it needs the token. */
const sellerReads = (csrfToken: string): RowReads<PickedSeller> => ({
  find: (text) =>
    callApi<PageAnswer<PickedSeller>>(
      'POST',
      'sellers/admin/sellers/list',
      {
        view: 'all',
        ...(text.length < SEARCH_MIN ? {} : { q: text }),
        sort: 'queue',
        direction: 'desc',
        paging: 'pages',
        page: 1,
        pageSize: SEARCH_SIZE,
      },
      csrfToken,
    ),
});

/**
 * Stores an admin picks by the start of their name. The sellers list has no lookup by id, so the
 * caller keeps the names it was given (`nameOf`, null when not known). Needs
 * `sellers.seller.view`. See {@link PickerField}.
 */
export function SellerPickerField({
  csrfToken,
  nameOf,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & {
  readonly csrfToken: string;
  readonly nameOf: (sellerId: string) => string | null;
}) {
  const t = useTranslations('picker');
  const search = useRowSearch(sellerReads(csrfToken));
  const optionOf = (id: string): SearchSelectOption => ({
    value: id,
    label:
      search.found.find((row) => row.sellerId === id)?.storeName ??
      nameOf(id) ??
      t('seller.unnamed', { id: shortId(id) }),
  });
  return (
    <PickerField
      {...field}
      kind="seller"
      source={{
        optionOf,
        offered: search.found.map((row) => optionOf(row.sellerId)),
        loading: search.kind === 'loading',
        failed:
          search.kind === 'failed'
            ? { text: t('search-failed'), onRetry: () => void search.search(search.query) }
            : undefined,
        server: {
          answers: search.answers,
          onSearch: (text) => void search.search(text),
          total: search.total,
          more: search.more,
          searching: search.kind === 'loading',
          // The caller keeps the name of each pick from `onChange`.
          rememberFound: () => undefined,
        },
      }}
    />
  );
}
