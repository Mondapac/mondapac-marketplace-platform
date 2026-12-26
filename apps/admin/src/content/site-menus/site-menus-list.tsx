'use client';

import { CARD_TABLE, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { shortInstantInZone } from '../../shared/format.ts';
import { partsText } from '../../shared/intl.ts';
import { SiteMenuStatusBadges } from './site-menu-parts.tsx';
import {
  BROWSE_MENU_PATH,
  LEFT_MENU_PATH,
  type SiteMenu,
  type SiteMenuList,
  type SiteMenuRow,
} from './site-menu-types.ts';

const PATHS: Readonly<Record<SiteMenu, string>> = {
  left: LEFT_MENU_PATH,
  browse: BROWSE_MENU_PATH,
};

/**
 * CMS › Menus (design v7, section 5): the buyer site's two fixed menus, always both, so no create,
 * delete or super list. Each row opens its own editor; on a phone each row is a card. The bar under
 * the header is the mega menus' own page, linked at the top for who may open it.
 */
export function SiteMenusList({
  list,
  zone,
  megaMenusLink,
}: {
  readonly list: SiteMenuList;
  readonly zone: string;
  readonly megaMenusLink: boolean;
}) {
  const t = useTranslations('content.site-menus');
  const locale = useLocale();
  const itemsOf = (row: SiteMenuRow): string =>
    row.menu === 'left'
      ? t('list.left-items', { count: row.counts.links })
      : row.counts.categories === null
        ? t('list.browse-auto', { count: row.counts.links })
        : t('list.browse-items', {
            count: row.counts.links,
            categories: row.counts.categories,
          });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} />
      <p className="m-0 text-sm text-fg-muted">
        {megaMenusLink
          ? t.rich('mega-line', {
              link: (chunks) => (
                <Link className="text-link underline" href="/content/mega-menus">
                  {chunks}
                </Link>
              ),
            })
          : t('mega-line-plain')}
      </p>
      <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {(['menu', 'where', 'items', 'status', 'changed'] as const).map((column) => (
                <th key={column} scope="col" className="px-4 py-3 text-start font-medium">
                  {t(`list.col.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {list.items.map((row) => (
              <tr key={row.menu} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <Link
                    className="font-medium break-words text-link underline"
                    href={PATHS[row.menu]}
                  >
                    {t(`${row.menu}.title`)}
                  </Link>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('list.col.where')}>
                  {t(`${row.menu}.where`)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('list.col.items')}>
                  {itemsOf(row)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('list.col.status')}>
                  <span className="flex flex-wrap gap-1.5">
                    <SiteMenuStatusBadges status={row.status} />
                  </span>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('list.col.changed')}>
                  {row.updatedAt === null
                    ? t('list.never')
                    : partsText(
                        [
                          shortInstantInZone(row.updatedAt, locale, zone, true),
                          row.updatedBy?.displayName,
                        ].filter((part) => part !== undefined),
                        locale,
                        ', ',
                      )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
