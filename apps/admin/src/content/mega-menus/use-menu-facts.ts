'use client';

import { useLocale, useTranslations } from 'next-intl';
import { partsText } from '../../shared/intl.ts';
import { LINK_PAGES, type LinkPage } from '../../shared/picker/page-picker-field.tsx';
import { useRowLookup, type PickerReads } from '../../shared/picker/picker-lookup.ts';
import { PRODUCTS, thumbOf } from '../../shared/picker/product-picker-field.tsx';
import {
  useSiteCategories,
  type SiteCategories,
  type SiteCategory,
} from '../../shared/picker/site-category-picker-field.tsx';
import { shortId } from '../../shared/short-id.ts';
import { entriesOf, pickOf, sameTarget } from './menu-document.ts';
import type { LinkStatus, MenuDocument, MenuTarget, MenuView } from './menu-types.ts';

/** What the panel knows of a target now: its live name, its address or path, its picture. */
export interface TargetFacts {
  readonly name: string;
  /** The live name was read; false while it is not known (then `name` stands in for it). */
  readonly named: boolean;
  readonly detail: string;
  readonly picture: string | null;
}
export interface MenuFacts {
  readonly of: (target: MenuTarget) => TargetFacts;
  /** Whether buyers get an entry now; null while (or because) the panel cannot tell. */
  readonly statusOf: (id: string, target: MenuTarget) => LinkStatus | null;
  readonly categories: SiteCategories;
  /** The subcategories an automatic column shows, in the admin's order. */
  readonly childrenOf: (categoryId: string) => readonly SiteCategory[];
}

/** `order-tracking` as "Order tracking", while a page's own title is not known. */
const words = (key: string): string => {
  const text = key.replaceAll('-', ' ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

/**
 * Names and live states of everything a menu links to, read from their owners and never from the
 * document. A read that fails (no permission, no connection) leaves a stand-in name and the status
 * the API gave with the saved draft.
 */
export function useMenuFacts(
  document: MenuDocument,
  saved: Pick<MenuView, 'draft' | 'linkStatus'>,
  /** The page list needs the edit key; without it no read is made. */
  canEdit: boolean,
  /** Another editor's page list (CMS › Menus); a constant. */
  pageReads: PickerReads<LinkPage> = LINK_PAGES,
): MenuFacts {
  const locale = useLocale();
  const t = useTranslations('picker');
  const kinds = useTranslations('content.mega-menus.type');
  const categories = useSiteCategories();
  const targets = entriesOf(document).map(([, target]) => target);
  const picksOf = (wanted: (target: MenuTarget) => boolean) => [
    ...new Set(targets.filter(wanted).flatMap((target) => pickOf(target) ?? [])),
  ];
  const pages = useRowLookup(
    canEdit
      ? picksOf((target) => ['site-page', 'info-page', 'landing-page'].includes(target.kind))
      : [],
    pageReads,
  );
  const products = useRowLookup(
    picksOf((target) => target.kind === 'product'),
    PRODUCTS,
  );
  const savedTargets = new Map<string, MenuTarget>(entriesOf(saved.draft.document));

  return {
    categories,
    childrenOf: (categoryId) =>
      categories.rows.filter((row) => row.parentId === categoryId && row.inMenu),
    of: (target) => {
      switch (target.kind) {
        case 'path':
        case 'external': {
          const address = target.kind === 'path' ? target.path : target.url;
          return { name: address, named: false, detail: address, picture: null };
        }
        case 'category': {
          const row = categories.rowOf(target.id);
          return {
            name: row?.name ?? t('category.unnamed', { id: shortId(target.id) }),
            named: row !== null,
            detail: partsText(
              [
                kinds('category'),
                ...[partsText(categories.pathOf(target.id), locale, ' › ')].filter(Boolean),
              ],
              locale,
            ),
            picture: null,
          };
        }
        case 'product': {
          const row = products.rowOf(target.id);
          return {
            name: row?.name ?? row?.productCode ?? t('product.unnamed', { id: shortId(target.id) }),
            named: row !== null,
            detail: partsText(
              [kinds('product'), ...(row === null ? [] : [row.productCode])],
              locale,
            ),
            picture: row === null ? null : thumbOf(row),
          };
        }
        default: {
          const row = pages.rowOf(pickOf(target)!);
          const key = 'key' in target ? words(target.key) : shortId(target.id);
          return {
            name:
              row?.title ??
              (target.kind === 'landing-page' ? t('page.unnamed', { name: key }) : key),
            named: row !== null,
            detail: partsText(
              [t(`page.kind.${target.kind}`), ...(row === null ? [] : [row.path])],
              locale,
            ),
            picture: null,
          };
        }
      }
    },
    statusOf: (id, target) => {
      const before = savedTargets.get(id);
      const fallback =
        before !== undefined && sameTarget(before, target) ? (saved.linkStatus[id] ?? null) : null;
      switch (target.kind) {
        case 'path':
        case 'external':
          return 'live';
        case 'category':
          if (categories.state !== 'ready') return fallback;
          return categories.rowOf(target.id)?.inMenu === true ? 'live' : 'category-hidden';
        case 'product': {
          const row = products.rowOf(target.id);
          if (row !== null) return row.status === 'published' ? 'live' : 'product-not-live';
          return products.isMissing(target.id) ? 'product-not-live' : fallback;
        }
        default: {
          const ref = pickOf(target)!;
          const row = pages.rowOf(ref);
          if (row !== null) return row.live ? 'live' : 'page-not-live';
          return pages.isMissing(ref) ? 'page-not-live' : fallback;
        }
      }
    },
  };
}
