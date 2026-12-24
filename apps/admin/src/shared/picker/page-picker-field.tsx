'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { PickerField, serverOf, type PickerFieldProps } from './picker-field.tsx';
import { LOOKUP_CHUNK, SEARCH_SIZE, useRowSource, type PickerReads } from './picker-lookup.ts';

/** One page of the buyer site a link may go to (`GET storefront/admin/link-pages`). */
export interface LinkPage {
  /** `<kind>:<key or id>`, the id of a pick. */
  readonly ref: string;
  readonly kind: 'site-page' | 'info-page' | 'landing-page';
  readonly key: string;
  readonly title: string;
  readonly path: string;
  readonly live: boolean;
}

/** A lookup by refs answers every one of them; `pageSize` is only for a search. */
export const LINK_PAGES: PickerReads<LinkPage> = {
  idOf: (page) => page.ref,
  lookupPath: (refs) => `storefront/admin/link-pages?ids=${refs.slice(0, LOOKUP_CHUNK).join(',')}`,
  searchPath: (text) =>
    `storefront/admin/link-pages?pageSize=${SEARCH_SIZE}${
      text === '' ? '' : `&q=${encodeURIComponent(text)}`
    }`,
};

/** The same list for "Shown on": the pages that may have a mega menu of their own. */
export const MENU_PAGES: PickerReads<LinkPage> = {
  idOf: (page) => page.ref,
  lookupPath: (refs) =>
    `storefront/admin/link-pages?use=shown-on&ids=${refs.slice(0, LOOKUP_CHUNK).join(',')}`,
  searchPath: (text) =>
    `storefront/admin/link-pages?use=shown-on&pageSize=${SEARCH_SIZE}${
      text === '' ? '' : `&q=${encodeURIComponent(text)}`
    }`,
};

/**
 * Pages of the buyer site an admin picks by name: fixed site pages, information pages and landing
 * pages in one list, each with its kind, its address and a note when buyers cannot open it now.
 * A pick's id is its `ref`, unless `reads` names it otherwise. See {@link PickerField}.
 */
export function PagePickerField({
  reads = LINK_PAGES,
  accepts = () => true,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & {
  /** Which pages: those a link may go to, or {@link MENU_PAGES}. A constant. */
  readonly reads?: PickerReads<LinkPage>;
  /** Leaves out the pages the caller may not use. */
  readonly accepts?: (page: LinkPage) => boolean;
}) {
  const t = useTranslations('picker');
  const rows = useRowSource(field.ids, reads);
  const optionOf = (ref: string, page = rows.rowOf(ref)): SearchSelectOption =>
    page === null
      ? {
          value: ref,
          label: t('page.unnamed', { name: ref.slice(ref.indexOf(':') + 1) }),
          ...(rows.isMissing(ref) ? { note: t('not-live') } : {}),
        }
      : {
          value: ref,
          label: page.title,
          description: `${t(`page.kind.${page.kind}`)} · ${page.path}`,
          ...(page.live ? {} : { note: t('not-live') }),
        };
  return (
    <PickerField
      {...field}
      kind="page"
      source={{
        optionOf: (ref) => optionOf(ref),
        offered: rows.search.found.filter(accepts).map((page) => optionOf(reads.idOf(page), page)),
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
