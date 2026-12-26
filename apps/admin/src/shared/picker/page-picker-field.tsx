'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { partsText } from '../intl.ts';
import { PickerField, serverOf, type PickerFieldProps } from './picker-field.tsx';
import { shortId } from '../short-id.ts';
import {
  LOOKUP_CHUNK,
  SEARCH_SIZE,
  useRowSource,
  type PickerReads,
  type RowSource,
} from './picker-lookup.ts';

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

/** What stands in for the title of a page that is not known: its key, or the end of its id. */
const nameOf = (ref: string): string => {
  const key = ref.slice(ref.indexOf(':') + 1);
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(key) ? shortId(key) : key;
};

/** The landing pages alone, each by its page id. */
export const LANDING_PAGES: PickerReads<LinkPage> = {
  idOf: (page) => page.key,
  lookupPath: (ids) => LINK_PAGES.lookupPath(ids.map((id) => `landing-page:${id}`)),
  // Only landing pages live under /l/, so nothing typed asks for them alone.
  searchPath: (text) =>
    `storefront/admin/link-pages?pageSize=50&q=${encodeURIComponent(text === '' ? '/l/' : text)}`,
};
export const isLandingPage = (page: LinkPage): boolean => page.kind === 'landing-page';

/**
 * Pages of the buyer site an admin picks by name: fixed site pages, information pages and landing
 * pages in one list, each with its kind, its address and a note when buyers cannot open it now.
 * A pick's id is its `ref`, unless `reads` names it otherwise. See {@link PickerField}.
 */
export function PagePickerField({
  reads = LINK_PAGES,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & {
  /** Which pages: those a link may go to, or {@link MENU_PAGES}. A constant. */
  readonly reads?: PickerReads<LinkPage>;
  /** Leaves out the pages the caller may not use. */
  readonly accepts?: (page: LinkPage) => boolean;
}) {
  return <PageRowsPickerField {...field} reads={reads} rows={useRowSource(field.ids, reads)} />;
}

/** {@link PagePickerField} for a caller that holds the rows, to name the pages itself too. */
export function PageRowsPickerField({
  reads,
  rows,
  accepts = () => true,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & {
  /** What `rows` was read with. */
  readonly reads: PickerReads<LinkPage>;
  readonly rows: RowSource<LinkPage>;
  readonly accepts?: (page: LinkPage) => boolean;
}) {
  const t = useTranslations('picker');
  const locale = useLocale();
  const optionOf = (ref: string, page = rows.rowOf(ref)): SearchSelectOption =>
    page === null
      ? {
          value: ref,
          label: t('page.unnamed', { name: nameOf(ref) }),
          ...(rows.isMissing(ref) ? { note: t('not-live') } : {}),
        }
      : {
          value: ref,
          label: page.title,
          description: partsText([t(`page.kind.${page.kind}`), page.path], locale),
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
