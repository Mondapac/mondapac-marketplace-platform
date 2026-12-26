'use client';

import { Button, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import {
  API_UNLINKED,
  UNLINKED_TABS,
  brandPath,
  newBrandFromName,
  typedProductsHref,
  type UnlinkedNameRow,
} from './types.ts';
import { listText } from '../shared/intl.ts';

/** What a row or the bulk menu asks the page to open or run. */
export type UnlinkedAction =
  | { readonly kind: 'link'; readonly row: UnlinkedNameRow }
  | {
      readonly kind: 'ignore';
      readonly ignored: boolean;
      readonly rows: readonly UnlinkedNameRow[];
    };

/** At most this many other spellings are named under the main one; the rest are a count. */
const SPELLINGS_SHOWN = 3;

/**
 * The Unlinked names list (brands v2 phase 3, design 5.1): brand names sellers typed on published
 * products that match no brand, one row per name key (every spelling of it), as a super list. Views
 * Open and Ignored; search; filter «only from several sellers»; sort by products, sellers, name or
 * spellings; column picker; export; saved filters; bulk Ignore and Stop ignoring on the ticked rows.
 * The Closest brand cell offers «Link to {brand}» at once; the row menu has Link to…, Create
 * brand… (the new brand page with this name, linked after the save), View products (the Products list
 * filtered by this name), Ignore or Stop ignoring.
 */
export function UnlinkedNamesList({
  paging,
  accountId,
  marketId,
  csrfToken,
  refreshKey,
  canEdit,
  onAction,
  headerAction,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly refreshKey: number;
  /** The caller holds `catalog.brand.edit`: the bulk menu and the writes in the row menu. */
  readonly canEdit: boolean;
  readonly onAction: (action: UnlinkedAction) => void;
  readonly headerAction: React.ReactNode;
  readonly dialogs: React.ReactNode;
}) {
  const pageLocale = useLocale();
  const tl = useTranslations('brands.unlinked.list');

  const rowActions = useCallback(
    (row: UnlinkedNameRow): readonly MenuItem[] => {
      const items: MenuItem[] = [];
      if (row.actions.includes('link')) {
        items.push({
          id: 'link',
          label: tl('actions.link'),
          onSelect: () => onAction({ kind: 'link', row }),
        });
        items.push({
          id: 'create',
          label: tl('actions.create'),
          onSelect: () => window.location.assign(newBrandFromName(row.name, row.nameKey)),
        });
      }
      items.push({
        id: 'products',
        label: tl('actions.products'),
        onSelect: () => window.location.assign(typedProductsHref(row)),
      });
      if (row.closestBrand !== null) {
        const closest = row.closestBrand;
        items.push({
          id: 'closest',
          label: tl('actions.open-closest', { name: closest.name }),
          onSelect: () => window.location.assign(brandPath(closest.id)),
        });
      }
      if (row.actions.includes('ignore')) {
        items.push({
          id: 'ignore',
          label: tl('actions.ignore'),
          onSelect: () => onAction({ kind: 'ignore', ignored: true, rows: [row] }),
        });
      }
      if (row.actions.includes('unignore')) {
        items.push({
          id: 'unignore',
          label: tl('actions.unignore'),
          onSelect: () => onAction({ kind: 'ignore', ignored: false, rows: [row] }),
        });
      }
      return items;
    },
    [tl, onAction],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<UnlinkedNameRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            cell: (row) => {
              const others = row.spellings.filter((spelling) => spelling.text !== row.name);
              const shown = others.slice(0, SPELLINGS_SHOWN);
              const more = row.spellingCount - 1 - shown.length;
              return (
                <div className="min-w-0">
                  <p className="font-semibold wrap-anywhere text-fg">
                    <bdi>{row.name}</bdi>
                  </p>
                  {shown.length === 0 ? null : (
                    <p className="text-sm wrap-anywhere text-fg-muted">
                      {tl('also', {
                        spellings: listText(
                          shown.map((each) => each.text),
                          pageLocale,
                        ),
                      })}
                      {more > 0 ? ` ${tl('also-more', { count: more })}` : ''}
                    </p>
                  )}
                </div>
              );
            },
          };
        case 'products':
          return { id, header, cell: (row) => <span>{row.productCount}</span> };
        case 'sellers':
          return { id, header, cell: (row) => <span>{row.sellerCount}</span> };
        case 'spellings':
          return { id, header, cell: (row) => <span>{row.spellingCount}</span> };
        default:
          return {
            id,
            header,
            cell: (row) => {
              const closest = row.closestBrand;
              if (closest === null) return <span aria-label={tl('no-closest')}>{'—'}</span>;
              return (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a className="text-link underline wrap-anywhere" href={brandPath(closest.id)}>
                    <bdi>{closest.name}</bdi>
                  </a>
                  {row.actions.includes('link') ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onAction({ kind: 'link', row })}
                    >
                      {tl('link-to', { name: closest.name })}
                    </Button>
                  ) : null}
                </div>
              );
            },
          };
      }
    },
    [tl, onAction],
  );

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'onlyFromSeveralSellers',
        label: tl('filter.name.onlyFromSeveralSellers'),
        options: [{ value: 'true', label: tl('filter.value.onlyFromSeveralSellers') }],
      },
    ],
    [tl],
  );

  const bulk = useMemo(
    () => [
      {
        id: 'ignore',
        label: tl('bulk.ignore'),
        run: (rows: readonly UnlinkedNameRow[]) =>
          onAction({ kind: 'ignore', ignored: true, rows }),
      },
      {
        id: 'unignore',
        label: tl('bulk.unignore'),
        run: (rows: readonly UnlinkedNameRow[]) =>
          onAction({ kind: 'ignore', ignored: false, rows }),
      },
    ],
    [tl, onAction],
  );

  const config: PagedListConfig<UnlinkedNameRow> = useMemo(
    () => ({
      ns: 'brands.unlinked.list',
      endpoint: API_UNLINKED,
      exportEndpoint: `${API_UNLINKED}/export`,
      exportName: 'unlinked-brand-names',
      exportKeepsSort: true,
      rowId: (row) => row.nameKey,
      rowName: (row) => row.name,
      tabs: UNLINKED_TABS,
      tabParams: (tab) => ({ view: tab === 'ignored' ? 'ignored' : undefined }),
      search: { max: 100 },
      sorts: [
        {
          id: 'products',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'sellers',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'spellings',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'name',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
      ],
      defaultSort: 'products',
      fixedColumns: ['name'],
      optionalColumns: ['products', 'sellers', 'spellings', 'closest'],
      defaultColumns: ['products', 'sellers', 'closest'],
      columnDefs,
      rowActions,
      bulk: canEdit ? bulk : [],
      icon: 'search',
      savedKey: 'admin.catalog.unlinked-brand-names',
    }),
    [tl, columnDefs, rowActions, canEdit, bulk],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      heading={headerAction}
      dialogs={dialogs}
    />
  );
}
