'use client';

import { Badge, Button, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import { callApi } from '../api/client.ts';
import { PagedSuperList } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedAnswer,
  PagedFilterField,
  PagedListConfig,
} from '../shared/paged-list/types.ts';
import { presetRange, DATE_PRESETS } from '../sales/date-presets.ts';
import { shortId } from '../shared/short-id.ts';
import { When } from '../shared/when.tsx';
import { COUNTRY_CODES } from './country-codes.ts';
import type { BulkKind } from './brand-bulk-dialog.tsx';
import {
  API_BRANDS,
  STATUS_OF,
  TABS,
  type Tab,
  type BrandListRow,
  type BrandRow,
  type BrandStatus,
} from './types.ts';

export type RowDialog =
  | { readonly kind: 'form'; readonly brand?: BrandRow }
  | {
      readonly kind: 'confirm';
      readonly action: 'approve' | 'reject' | 'archive';
      readonly brand: BrandRow;
    }
  | { readonly kind: 'bulk'; readonly action: BulkKind; readonly rows: readonly BrandListRow[] };

const productsHref = (row: BrandRow): string =>
  `/catalog/products?brandId=${row.id}&brandName=${encodeURIComponent(row.name.slice(0, 120))}`;

const STATUS_TONE: Record<BrandStatus, 'success' | 'attention' | 'neutral'> = {
  active: 'success',
  draft: 'attention',
  archived: 'neutral',
};

const initialsOf = (name: string): string =>
  name
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, 2)
    .map((word) => (Array.from(word.replace(/[^\p{L}\p{N}]/gu, ''))[0] ?? '').toUpperCase())
    .join('');

/**
 * The brands list as a super list (brands v2, phase 1): one view row (Active, Proposed, Archived,
 * All), search by name, slug or alias, filters (origin, created, no logo, no products, proposed by
 * a seller), sort (also by products), column picker, selection with the bulk decisions (Approve,
 * Turn down, Archive, Merge into…, Set origin country) and the row Actions menu: Open, View on
 * site, View products, Approve… (a proposal), Merge into…, Archive… (Turn down… for a proposal),
 * as many as the API names for the row. The page owns the dialogs they open.
 */
export function BrandsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  onOpen,
  refreshKey,
  headerAction,
  dialogs,
  canEdit,
  storefrontOrigin,
  onCreate,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the Created presets (ADR-0005). */
  readonly zone: string;
  /** For saving, renaming, moving and deleting saved filters. */
  readonly csrfToken: string;
  readonly onOpen: (dialog: RowDialog) => void;
  readonly refreshKey: number;
  readonly headerAction: React.ReactNode;
  readonly dialogs: React.ReactNode;
  /** The caller holds `catalog.brand.edit`: the bulk decisions and the empty state's New brand. */
  readonly canEdit: boolean;
  /** The storefront's origin for «View on site», or null when the panel has none. */
  readonly storefrontOrigin: string | null;
  readonly onCreate: () => void;
}) {
  const t = useTranslations('brands');
  const tl = useTranslations('brands.list');
  const tp = useTranslations('sales-lists.date-preset');

  const rowActions = useCallback(
    (row: BrandListRow): readonly MenuItem[] => {
      const can = (id: string) => row.actions.includes(id);
      const items: MenuItem[] = [];
      if (can('edit')) {
        items.push({
          id: 'edit',
          label: tl('actions.open'),
          onSelect: () => onOpen({ kind: 'form', brand: row }),
        });
      }
      if (row.status === 'active' && storefrontOrigin !== null) {
        items.push({
          id: 'site',
          label: tl('actions.site'),
          onSelect: () =>
            window.open(`${storefrontOrigin}/brands/${row.slug}`, '_blank', 'noopener,noreferrer'),
        });
      }
      items.push({
        id: 'products',
        label: tl('actions.products'),
        onSelect: () => window.location.assign(productsHref(row)),
      });
      if (row.status === 'draft' && can('edit')) {
        items.push({
          id: 'approve',
          label: tl('actions.approve'),
          onSelect: () => onOpen({ kind: 'confirm', action: 'approve', brand: row }),
        });
      }
      if (can('merge') && row.status !== 'archived') {
        items.push({
          id: 'merge',
          label: tl('actions.merge'),
          onSelect: () => onOpen({ kind: 'bulk', action: 'merge', rows: [row] }),
        });
      }
      if (can('deactivate')) {
        const proposal = row.status === 'draft';
        items.push({
          id: 'deactivate',
          label: tl(proposal ? 'actions.reject' : 'actions.archive'),
          tone: 'critical',
          onSelect: () =>
            onOpen({ kind: 'confirm', action: proposal ? 'reject' : 'archive', brand: row }),
        });
      }
      return items;
    },
    [tl, onOpen, storefrontOrigin],
  );

  const regionNames = useMemo(() => new Intl.DisplayNames(['en'], { type: 'region' }), []);

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<BrandListRow> => {
      switch (id) {
        case 'brand':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-fg-muted"
                >
                  {initialsOf(row.name)}
                </span>
                <div className="min-w-0">
                  <p className="font-semibold wrap-anywhere text-fg">{row.name}</p>
                  <p className="text-sm wrap-anywhere text-fg-muted">/brands/{row.slug}</p>
                  {row.status === 'draft' && row.proposedBySellerId !== null ? (
                    <p className="text-sm text-fg-muted">
                      {t('proposed-by')}{' '}
                      <a
                        className="whitespace-nowrap text-link underline"
                        href={`/sellers/${row.proposedBySellerId}`}
                        title={row.proposedBySellerId}
                      >
                        {row.proposedBySellerName ??
                          t('seller-fallback', { id: shortId(row.proposedBySellerId) })}
                      </a>
                    </p>
                  ) : null}
                  {row.status === 'archived' && row.mergedIntoId !== null ? (
                    <p className="text-sm text-fg-muted" title={row.mergedIntoId}>
                      {row.mergedIntoName === null
                        ? t('merged-into', { id: shortId(row.mergedIntoId) })
                        : t('merged-into-name', { name: row.mergedIntoName })}
                    </p>
                  ) : null}
                </div>
              </div>
            ),
          };
        case 'status':
          return {
            id,
            header,
            corner: true,
            cell: (row) => (
              <Badge tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
            ),
          };
        case 'products':
          return {
            id,
            header,
            cell: (row) =>
              row.productCount === 0 ? (
                <span>0</span>
              ) : (
                <a className="text-link underline" href={productsHref(row)}>
                  {row.productCount}
                </a>
              ),
          };
        case 'sellers':
          return { id, header, cell: (row) => <span>{row.sellerCount}</span> };
        case 'aliases':
          return { id, header, cell: (row) => <span>{row.aliasCount}</span> };
        case 'origin':
          return {
            id,
            header,
            cell: (row) =>
              row.originCountry === null ? (
                <span aria-label={t('not-set')}>{'—'}</span>
              ) : (
                <span>{regionNames.of(row.originCountry) ?? row.originCountry}</span>
              ),
          };
        default:
          return {
            id,
            header,
            skeleton: 'date',
            cell: (row) => <When iso={row.updatedAt} missing="—" zone={zone} />,
          };
      }
    },
    [t, zone, regionNames],
  );

  // Origin country: the names are the browser's, in English (the panel is English); the value is the code.
  const fields: readonly PagedFilterField[] = useMemo(() => {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    return [
      {
        id: 'originCountry',
        label: tl('filter.name.originCountry'),
        options: COUNTRY_CODES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort(
          (a, b) => a.label.localeCompare(b.label, 'en'),
        ),
      },
      {
        id: 'onlyWithoutLogo',
        label: tl('filter.name.onlyWithoutLogo'),
        options: [{ value: 'true', label: tl('filter.value.onlyWithoutLogo') }],
      },
      {
        id: 'onlyWithoutProducts',
        label: tl('filter.name.onlyWithoutProducts'),
        options: [{ value: 'true', label: tl('filter.value.onlyWithoutProducts') }],
      },
      {
        id: 'onlyProposedBySellers',
        label: tl('filter.name.onlyProposedBySellers'),
        options: [{ value: 'true', label: tl('filter.value.onlyProposedBySellers') }],
      },
      {
        id: 'created',
        label: tl('filter.name.created'),
        range: { from: 'createdFrom', to: 'createdTo' },
        options: DATE_PRESETS.map((preset) => ({ value: preset, label: tp(preset) })),
      },
    ];
  }, [tl, tp]);

  // A preset is read on the clock of the list's zone at each load (ADR-0005).
  const dateRange = useCallback(
    (preset: string) =>
      DATE_PRESETS.some((each) => each === preset)
        ? presetRange(preset as (typeof DATE_PRESETS)[number], zone, new Date())
        : null,
    [zone],
  );

  const bulkActions = useMemo(
    () =>
      (['approve', 'turn-down', 'archive', 'merge', 'set-origin'] as const).map((action) => ({
        id: action,
        label: tl(`bulk.${action}`),
        run: (rows: readonly BrandListRow[]) => onOpen({ kind: 'bulk', action, rows }),
      })),
    [tl, onOpen],
  );

  const config: PagedListConfig<BrandListRow> = useMemo(
    () => ({
      ns: 'brands.list',
      endpoint: API_BRANDS,
      exportEndpoint: `${API_BRANDS}/export`,
      exportName: 'brands',
      rowId: (row) => row.id,
      rowName: (row) => row.name,
      tabs: TABS,
      tabParams: (tab) => (tab === 'all' ? {} : { status: STATUS_OF[tab as Exclude<Tab, 'all'>] }),
      search: { max: 100 },
      sorts: [
        {
          id: 'name',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'status',
          orders: [tl('sort.az.first'), tl('sort.az.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'products',
          orders: [tl('sort.count.first'), tl('sort.count.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'created',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
        {
          id: 'updated',
          orders: [tl('sort.date.first'), tl('sort.date.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'name',
      // The status column is the card's corner on a phone; status is also the tab, so it is optional.
      fixedColumns: ['brand'],
      optionalColumns: ['products', 'sellers', 'aliases', 'origin', 'status', 'updated'],
      defaultColumns: ['products', 'sellers', 'aliases', 'origin', 'status', 'updated'],
      columnDefs,
      rowActions,
      bulk: canEdit ? bulkActions : [],
      emptyAction: canEdit ? <Button onClick={onCreate}>{t('new')}</Button> : undefined,
      rowLink: {
        open: (row) =>
          row.actions.includes('edit') ? () => onOpen({ kind: 'form', brand: row }) : null,
      },
      icon: 'package',
      savedKey: 'admin.catalog.brands',
    }),
    [tl, columnDefs, rowActions, onOpen, canEdit, bulkActions, onCreate, t],
  );

  // The Proposed tab shows how many brands wait (as before: up to 100, then "100+").
  const loadCounts = useCallback(async () => {
    const result = await callApi<PagedAnswer<BrandListRow>>(
      'GET',
      `${API_BRANDS}?status=draft&page=1&pageSize=1&paging=pages`,
    );
    if (!result.ok || result.body.total === null) return null;
    return { draft: result.body.total };
  }, []);

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={dateRange}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      heading={headerAction}
      dialogs={dialogs}
    />
  );
}
