'use client';

import { useLocale, useTranslations } from 'next-intl';
import { partsText } from '../../shared/intl.ts';
import { MENU_PAGES } from '../../shared/picker/page-picker-field.tsx';
import { useRowLookup } from '../../shared/picker/picker-lookup.ts';
import { shortId } from '../../shared/short-id.ts';
import { keyOf, type MenuPageRow } from './menu-settings-types.ts';

export interface PageNames {
  readonly nameOf: (row: MenuPageRow) => string;
  /** What it is, and its address when known: "Landing page · /l/ramadan". */
  readonly detailOf: (row: MenuPageRow) => string;
  /** Why the choice does nothing now, or null. */
  readonly noteOf: (row: MenuPageRow) => string | null;
}

/**
 * The names of the pages a menu was given. The API leaves out the title of a landing page that is
 * not live; an admin with the edit key reads it from the page list, anyone else sees a short id.
 */
export function usePageNames(rows: readonly MenuPageRow[], canEdit: boolean): PageNames {
  const locale = useLocale();
  const t = useTranslations('content.mega-menus.shown-on');
  const hidden = usePageLookup(rows, canEdit);
  const foundOf = (row: MenuPageRow) =>
    row.kind === 'landing-page' && row.title === null ? hidden.rowOf(row.target) : null;
  return {
    nameOf: (row) =>
      row.title ??
      foundOf(row)?.title ??
      t('unnamed', { kind: t(`kind.${row.kind}`), id: shortId(keyOf(row.target)) }),
    detailOf: (row) =>
      partsText(
        [t(`kind.${row.kind}`), row.path ?? foundOf(row)?.path ?? ''].filter((part) => part !== ''),
        locale,
      ),
    noteOf: (row) => (row.status === 'live' ? null : t(`status.${row.status}`)),
  };
}

const usePageLookup = (rows: readonly MenuPageRow[], canEdit: boolean) =>
  useRowLookup(
    canEdit
      ? rows
          .filter(
            (row) => row.kind === 'landing-page' && row.title === null && row.status !== 'missing',
          )
          .map((row) => row.target)
      : [],
    MENU_PAGES,
  );
