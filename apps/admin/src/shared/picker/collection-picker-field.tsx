'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { callApi } from '../../api/client.ts';
import {
  SHOWCASES_API_PATH,
  detailPath,
  type ShowcaseDetail,
  type ShowcaseStatus,
  type ShowcaseSummary,
} from '../../content/showcases/showcase-types.ts';
import { shortId } from '../short-id.ts';
import { PickerField, serverOf, type PickerFieldProps } from './picker-field.tsx';
import { useRowSource, type PageAnswer, type PickerCalls } from './picker-lookup.ts';

/** What the picker shows of a collection. */
export interface PickedCollection {
  readonly id: string;
  readonly internalName: string;
  readonly status: ShowcaseStatus;
  /** Its published products are picked by hand: the only collections that can be used. */
  readonly handPicked: boolean;
}

/** One full page of the library: the list cannot be asked for hand-picked ones only. */
const LIBRARY_ROWS = 100;
const isPublished = (status: ShowcaseStatus) => status !== 'draft' && status !== 'archived';

export const COLLECTIONS: PickerCalls<PickedCollection> = {
  idOf: (collection) => collection.id,
  // The library has no read by ids; a promotion holds at most ten.
  lookup: async (ids) => {
    const reads = await Promise.all(
      ids.map((id) => callApi<ShowcaseDetail>('GET', detailPath(id))),
    );
    const items: PickedCollection[] = [];
    for (const read of reads) {
      if (read.ok) {
        const { id, internalName, status, live } = read.body;
        const handPicked = live?.config?.source.kind === 'chosen';
        items.push({ id, internalName, status, handPicked });
      } else if (read.failure.status !== 404) return read;
    }
    return { ok: true, status: 200, body: { items, total: items.length } };
  },
  search: async (text) => {
    const read = await callApi<PageAnswer<ShowcaseSummary>>(
      'GET',
      `${SHOWCASES_API_PATH}?content=product&sort=name&direction=asc${
        text === '' ? '' : `&q=${encodeURIComponent(text)}`
      }&pageSize=${LIBRARY_ROWS}`,
    );
    if (!read.ok) return read;
    const { items: rows, total } = read.body;
    const items = rows
      .filter((row) => row.sourceKind === 'chosen' && isPublished(row.status))
      .map(({ id, internalName, status }) => ({ id, internalName, status, handPicked: true }));
    // Of the rest of the library it is not known how many could be picked.
    return {
      ...read,
      body: { items, total: null, hasNext: total !== null && total > rows.length },
    };
  },
};

/**
 * Collections an admin picks by name: published showcases whose products are picked by hand. It
 * needs `storefront.showcase.read`. See {@link PickerField}.
 */
export function CollectionPickerField(field: Omit<PickerFieldProps, 'kind' | 'source'>) {
  const t = useTranslations('picker');
  const rows = useRowSource(field.ids, COLLECTIONS);
  const optionOf = (id: string, collection = rows.rowOf(id)): SearchSelectOption => {
    const unusable =
      collection === null
        ? rows.isMissing(id)
        : !collection.handPicked || !isPublished(collection.status);
    return {
      value: id,
      label: collection?.internalName ?? t('collection.unnamed', { id: shortId(id) }),
      ...(unusable ? { note: t('collection.unusable') } : {}),
    };
  };
  return (
    <PickerField
      {...field}
      kind="collection"
      source={{
        optionOf: (id) => optionOf(id),
        offered: rows.search.found.map((collection) => optionOf(collection.id, collection)),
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
