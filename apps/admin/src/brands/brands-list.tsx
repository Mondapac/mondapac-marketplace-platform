'use client';

import { Badge, LinkButton, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCountries } from '../shared/code-words.ts';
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
import type { BulkKind } from './brand-bulk-dialog.tsx';
import { initialsOf } from './brand-initials.ts';
import {
  API_BRANDS,
  EXPORT_SIMILAR_MAX,
  NEW_BRAND_PATH,
  STATUS_OF,
  brandPath,
  logoThumbUrl,
  productsHref,
  TABS,
  type Tab,
  type BrandLanguage,
  type BrandListRow,
  type BrandRow,
  type BrandStatus,
} from './types.ts';

export type RowDialog =
  | {
      readonly kind: 'confirm';
      readonly action: 'approve' | 'reject';
      readonly brand: BrandRow;
    }
  | { readonly kind: 'restore'; readonly brand: BrandListRow }
  /** `ticked`: from the bulk menu, not one row's own menu. */
  | {
      readonly kind: 'archive' | 'merge';
      readonly rows: readonly BrandListRow[];
      readonly ticked: boolean;
      /** The brand to keep, picked already (from a refused Restore). */
      readonly targetId?: string;
    }
  | { readonly kind: 'bulk'; readonly action: BulkKind; readonly rows: readonly BrandListRow[] };

const STATUS_TONE: Record<BrandStatus, 'success' | 'attention' | 'neutral'> = {
  active: 'success',
  draft: 'attention',
  archived: 'neutral',
};

/**
 * The brands list as a super list (brands v2, phase 1): one view row (Active, Proposed, Archived,
 * All), search by name, slug or alias, filters (origin, created, no logo, no products, proposed by
 * a seller, no text in a language; three of them also as one-press chips under the views), sort (also by products), the
 * logo of each row (a grey «No logo» label where there is none), column picker, selection with the bulk decisions (Approve,
 * Turn down, Archive, Merge into…, Set origin country) and the row Actions menu: Open, View on
 * site, View products, Approve… (a proposal), Merge into…, Archive… (Turn down… for a proposal),
 * Restore… (an archived brand that was not merged),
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
  languages,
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
  /** The Market's languages for «Missing text in»; null (no such filter) while not known. */
  readonly languages: readonly BrandLanguage[] | null;
}) {
  const t = useTranslations('brands');
  const tl = useTranslations('brands.list');
  const countries = useCountries();
  const tp = useTranslations('sales-lists.date-preset');

  const rowActions = useCallback(
    (row: BrandListRow): readonly MenuItem[] => {
      const can = (id: string) => row.actions.includes(id);
      const items: MenuItem[] = [];
      // Every brand has its page; a reader sees it read-only.
      items.push({
        id: 'edit',
        label: tl('actions.open'),
        onSelect: () => window.location.assign(brandPath(row.id)),
      });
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
          onSelect: () => onOpen({ kind: 'merge', rows: [row], ticked: false }),
        });
      }
      if (can('deactivate')) {
        const proposal = row.status === 'draft';
        items.push({
          id: 'deactivate',
          label: tl(proposal ? 'actions.reject' : 'actions.archive'),
          tone: 'critical',
          onSelect: () =>
            onOpen(
              proposal
                ? { kind: 'confirm', action: 'reject', brand: row }
                : { kind: 'archive', rows: [row], ticked: false },
            ),
        });
      }
      // An archived brand that was not merged: a merged one comes back with Undo on its page.
      if (can('restore')) {
        items.push({
          id: 'restore',
          label: tl('actions.restore'),
          onSelect: () => onOpen({ kind: 'restore', brand: row }),
        });
      }
      return items;
    },
    [tl, onOpen, storefrontOrigin],
  );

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
                {row.logoImageId === null ? (
                  <span
                    aria-hidden="true"
                    className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold text-fg-muted"
                  >
                    {initialsOf(row.name)}
                  </span>
                ) : (
                  // Decorative: the name beside it says which brand it is.
                  <img
                    src={logoThumbUrl(row.logoImageId)}
                    alt=""
                    width={40}
                    height={40}
                    loading="lazy"
                    className="size-10 shrink-0 rounded-md border border-line bg-surface object-contain p-0.5"
                  />
                )}
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold wrap-anywhere text-fg">
                    <bdi>{row.name}</bdi>
                    {row.logoImageId === null ? (
                      <Badge tone="neutral">{tl('no-logo')}</Badge>
                    ) : null}
                  </p>
                  <p className="text-sm wrap-anywhere text-fg-muted">
                    <bdi dir="ltr">/brands/{row.slug}</bdi>
                  </p>
                  {row.status === 'draft' && row.proposedBySellerId !== null ? (
                    <p className="text-sm text-fg-muted">
                      {t('proposed-by')}{' '}
                      <a
                        className="whitespace-nowrap text-link underline"
                        href={`/sellers/${row.proposedBySellerId}`}
                        title={row.proposedBySellerId}
                      >
                        <bdi>
                          {row.proposedBySellerName ??
                            t('seller-fallback', { id: shortId(row.proposedBySellerId) })}
                        </bdi>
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
        case 'translations':
          // The source language is not counted; a text that needs an update is not done.
          return {
            id,
            header,
            cell: (row) =>
              row.translations.total === 0 ? (
                <span aria-label={t('not-set')}>{'—'}</span>
              ) : (
                <span>{tl('translations', { ...row.translations })}</span>
              ),
          };
        case 'similar':
          // The live brand nearest to a proposal; the proposal's page shows the rest.
          return {
            id,
            header,
            cell: (row) =>
              row.similar === null ? (
                <span aria-label={tl('similar.none')}>{'—'}</span>
              ) : (
                <span className="wrap-anywhere">
                  <a className="text-link underline" href={brandPath(row.similar.id)}>
                    <bdi>{row.similar.name}</bdi>
                  </a>
                  {row.similar.others === 0 ? null : (
                    <>
                      {' '}
                      <span aria-hidden="true" className="whitespace-nowrap">
                        {tl('similar.others', { count: row.similar.others })}
                      </span>
                      <span className="sr-only">
                        {tl('similar.others-label', { count: row.similar.others })}
                      </span>
                    </>
                  )}
                </span>
              ),
          };
        case 'origin':
          return {
            id,
            header,
            cell: (row) =>
              row.originCountry === null ? (
                <span aria-label={t('not-set')}>{'—'}</span>
              ) : (
                <span>{countries.nameOf(row.originCountry)}</span>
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
    [t, tl, zone, countries],
  );

  // Origin country: the names are the panel's; the value is the code.
  const fields: readonly PagedFilterField[] = useMemo(() => {
    // The languages texts are written in first; a turned-off one keeps its texts and says so.
    const missingIn = [...(languages ?? [])]
      .sort((a, b) => Number(b.writable) - Number(a.writable))
      .map(({ code, englishName, nativeName, state }) => {
        const language = englishName ?? nativeName ?? code;
        return {
          value: code,
          label: state === 'turned-off' ? tl('filter.turned-off', { language }) : language,
        };
      });
    return [
      {
        id: 'originCountry',
        label: tl('filter.name.originCountry'),
        options: countries.options,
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
      ...(languages === null || languages.length === 0
        ? []
        : [{ id: 'missingLocale', label: tl('filter.name.missingLocale'), options: missingIn }]),
      {
        id: 'created',
        label: tl('filter.name.created'),
        range: { from: 'createdFrom', to: 'createdTo' },
        options: DATE_PRESETS.map((preset) => ({ value: preset, label: tp(preset) })),
      },
    ];
  }, [tl, tp, languages]);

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
        run: (rows: readonly BrandListRow[]) =>
          onOpen(
            action === 'archive' || action === 'merge'
              ? { kind: action, rows, ticked: true }
              : { kind: 'bulk', action, rows },
          ),
      })),
    [tl, onOpen],
  );

  const config: PagedListConfig<BrandListRow> = useMemo(
    () => ({
      ns: 'brands.list',
      endpoint: API_BRANDS,
      exportEndpoint: `${API_BRANDS}/export`,
      exportName: 'brands',
      exportColumns: { similar: EXPORT_SIMILAR_MAX },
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
      columnTabs: { similar: ['draft'] },
      optionalColumns: [
        'similar',
        'products',
        'sellers',
        'aliases',
        'translations',
        'origin',
        'status',
        'updated',
      ],
      defaultColumns: [
        'similar',
        'products',
        'sellers',
        'aliases',
        'translations',
        'origin',
        'status',
        'updated',
      ],
      columnDefs,
      rowActions,
      bulk: canEdit ? bulkActions : [],
      quickFilters: [
        { field: 'onlyWithoutLogo', value: 'true' },
        { field: 'onlyWithoutProducts', value: 'true' },
        { field: 'onlyProposedBySellers', value: 'true' },
      ],
      emptyAction: canEdit ? <LinkButton href={NEW_BRAND_PATH}>{t('new')}</LinkButton> : undefined,
      rowLink: {
        href: (row) => brandPath(row.id),
      },
      icon: 'package',
      savedKey: 'admin.catalog.brands',
    }),
    [tl, columnDefs, rowActions, canEdit, bulkActions, t],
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
