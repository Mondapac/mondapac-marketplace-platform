'use client';

import { Badge, TextAreaField, toast, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { BulkDecideDialog } from '../../shared/paged-list/bulk-decide-dialog.tsx';
import { PagedSuperList } from '../../shared/paged-list/paged-super-list.tsx';
import { useDateFilter } from '../../shared/paged-list/use-date-filter.ts';
import type { ListPagingMode, PagedListConfig } from '../../shared/paged-list/types.ts';
import { When } from '../../shared/when.tsx';
import { RequestDecisionDialog } from './request-decision-dialog.tsx';
import {
  API_ACTIVITY_REQUESTS,
  REASON_MAX,
  REQUESTS_SAVED_KEY,
  REQUEST_COLUMNS,
  REQUEST_VIEWS,
  type ActivityName,
  type ActivityRequestRow,
  type RequestDecision,
  type RequestStatus,
} from './types.ts';
import { listText } from '../../shared/intl.ts';

const DECISIONS: readonly RequestDecision[] = ['approve', 'turn-down'];
const STATUS_TONE: Readonly<
  Record<RequestStatus, 'attention' | 'success' | 'critical' | 'neutral'>
> = {
  open: 'attention',
  approved: 'success',
  'turned-down': 'critical',
  withdrawn: 'neutral',
};

/**
 * The Requests queue of business activity changes (business activities v2 phase 3, PR 4): what
 * approved sellers asked to change, the oldest open request first. A super list: views by status
 * with counts, search by store name, Activity and Requested filters, sort, columns, saved
 * filters, selection, export, and Approve or Turn down from the row's Actions menu or for the
 * ticked rows. Approving asks a fresh two-step code. Activity names come from the Market's
 * activity list in its default language; an id the list does not name says "Unknown activity".
 */
export function ActivityRequestsList({
  activities,
  canDecide,
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
}: {
  /** The Market's activities, or null when this admin cannot read them (ids stay unnamed). */
  readonly activities: readonly ActivityName[] | null;
  /** The admin holds `sellers.business-activity.manage`. */
  readonly canDecide: boolean;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the table's times and of the Requested presets (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('business-activities.requests');
  const tl = useTranslations('business-activities.requests.list');
  const [open, setOpen] = useState<{
    row: ActivityRequestRow;
    decision: RequestDecision;
  } | null>(null);
  const [bulk, setBulk] = useState<{
    action: RequestDecision;
    rows: readonly ActivityRequestRow[];
  } | null>(null);
  const [bulkReason, setBulkReason] = useState('');
  const [refresh, setRefresh] = useState(0);

  const names = useMemo(
    () => new Map((activities ?? []).map((activity) => [activity.id, activity.name])),
    [activities],
  );
  const nameOf = useCallback(
    (id: string | null) => (id === null ? t('none') : (names.get(id) ?? t('unknown-activity'))),
    [names, t],
  );
  const listOf = useCallback(
    (ids: readonly string[]) =>
      listText(
        ids.map((id) => nameOf(id)),
        pageLocale,
      ),
    [nameOf],
  );
  const storeOf = useCallback(
    (row: ActivityRequestRow) => row.storeName ?? t('unnamed-store'),
    [t],
  );
  /** The change as lines: the new main activity, then what is added and what is removed. */
  const changeLines = useCallback(
    (row: ActivityRequestRow): string[] => [
      ...(row.mainChanged
        ? [
            t('change.main', {
              from: nameOf(row.before.mainActivityId),
              to: nameOf(row.requested.mainActivityId),
            }),
          ]
        : []),
      ...(row.added.length > 0 ? [t('change.added', { names: listOf(row.added) })] : []),
      ...(row.removed.length > 0 ? [t('change.removed', { names: listOf(row.removed) })] : []),
    ],
    [t, nameOf, listOf],
  );
  const changeText = useCallback(
    (row: ActivityRequestRow) => {
      const lines = changeLines(row);
      return lines.length === 0 ? t('change.none') : lines.join('; ');
    },
    [changeLines, t],
  );

  const rowActions = useCallback(
    (row: ActivityRequestRow): readonly MenuItem[] =>
      canDecide
        ? DECISIONS.filter((id) => row.actions.includes(id)).map((id) => ({
            id,
            label: t(`actions.${id}`),
            onSelect: () => setOpen({ row, decision: id }),
          }))
        : [],
    [t, canDecide],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<ActivityRequestRow> => {
      switch (id) {
        case 'store':
          return {
            id,
            header,
            primary: true,
            cell: (row) => (
              <a
                className="font-medium text-link underline wrap-anywhere"
                href={`/sellers/${encodeURIComponent(row.sellerId)}?tab=selling`}
              >
                <bdi>{storeOf(row)}</bdi>
              </a>
            ),
          };
        case 'change':
          return {
            id,
            header,
            cell: (row) => {
              const lines = changeLines(row);
              return lines.length === 0 ? (
                <span className="text-fg-muted">{t('change.none')}</span>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {lines.map((line) => (
                    <li key={line} className="wrap-anywhere">
                      {line}
                    </li>
                  ))}
                </ul>
              );
            },
          };
        case 'note':
          return {
            id,
            header,
            cell: (row) =>
              row.note === '' ? (
                <span className="text-fg-muted">—</span>
              ) : (
                <span className="line-clamp-3 wrap-anywhere" title={row.note}>
                  <bdi>{row.note}</bdi>
                </span>
              ),
          };
        case 'current':
          return {
            id,
            header,
            cell: (row) =>
              row.current.mainActivityId === null && row.current.extraActivityIds.length === 0 ? (
                <span className="text-fg-muted">{t('none')}</span>
              ) : (
                <span className="wrap-anywhere">
                  {row.current.mainActivityId === null
                    ? listOf(row.current.extraActivityIds)
                    : t('current', {
                        main: nameOf(row.current.mainActivityId),
                        count: row.current.extraActivityIds.length,
                        others: listOf(row.current.extraActivityIds),
                      })}
                </span>
              ),
          };
        case 'requested':
          return {
            id,
            header,
            skeleton: 'date',
            cell: (row) => <When iso={row.requestedAt} missing="" zone={zone} />,
          };
        case 'decided':
          return {
            id,
            header,
            skeleton: 'date',
            cell: (row) => <When iso={row.decidedAt} missing="—" zone={zone} />,
          };
        case 'reason':
          return {
            id,
            header,
            cell: (row) =>
              row.reason === null ? (
                <span className="text-fg-muted">—</span>
              ) : (
                <span className="line-clamp-3 wrap-anywhere" title={row.reason}>
                  <bdi>{row.reason}</bdi>
                </span>
              ),
          };
        case 'decided-by':
          return {
            id,
            header,
            cell: (row) =>
              row.decidedBy === null ? (
                <span className="text-fg-muted">—</span>
              ) : (
                <span className="wrap-anywhere">
                  <bdi>{row.decidedBy.name ?? t(`decider.${row.decidedBy.kind}`)}</bdi>
                </span>
              ),
          };
        default:
          return {
            id,
            header,
            cell: (row) => (
              <Badge tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Badge>
            ),
          };
      }
    },
    [t, zone, storeOf, changeLines, nameOf, listOf],
  );

  const config: PagedListConfig<ActivityRequestRow> = useMemo(
    () => ({
      ns: 'business-activities.requests.list',
      endpoint: API_ACTIVITY_REQUESTS,
      exportEndpoint: `${API_ACTIVITY_REQUESTS}/export`,
      exportName: 'business-activity-requests',
      exportKeepsSort: true,
      rowId: (row) => row.id,
      rowName: storeOf,
      tabs: [...REQUEST_VIEWS],
      tabParam: 'view',
      savedKey: REQUESTS_SAVED_KEY,
      savedViews: true,
      search: { max: 80 },
      sorts: [
        {
          id: 'requested',
          orders: [t('list.sort.date.first'), t('list.sort.date.second')],
          defaultDirection: 'asc',
        },
        {
          id: 'decided',
          orders: [t('list.sort.date.first'), t('list.sort.date.second')],
          defaultDirection: 'desc',
        },
      ],
      defaultSort: 'requested',
      fixedColumns: REQUEST_COLUMNS.fixed,
      optionalColumns: REQUEST_COLUMNS.optional,
      defaultColumns: REQUEST_COLUMNS.defaults,
      columnDefs,
      rowActions,
      ...(canDecide
        ? {
            bulk: DECISIONS.map((action) => ({
              id: action,
              label: t(`bulk.${action}`),
              run: (rows: readonly ActivityRequestRow[]) => {
                setBulkReason('');
                setBulk({ action, rows });
              },
            })),
          }
        : {}),
      icon: 'columns',
    }),
    [t, columnDefs, rowActions, storeOf, canDecide],
  );

  const requested = useDateFilter({
    id: 'when',
    label: tl('filter.name.when'),
    range: { from: 'from', to: 'to' },
    zone,
  });
  const fields = useMemo(
    () => [
      ...(activities === null || activities.length === 0
        ? []
        : [
            {
              id: 'activityId',
              label: tl('filter.name.activityId'),
              options: activities.map((activity) => ({
                value: activity.id,
                label: activity.name,
              })),
            },
          ]),
      requested.field,
    ],
    [activities, requested.field, tl],
  );
  // The view counts are the Market's whole queue (the route counts each status, unfiltered).
  const loadCounts = useCallback(async () => {
    const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
      'GET',
      `${API_ACTIVITY_REQUESTS}?paging=prev-next&pageSize=1`,
    );
    return result.ok ? result.body.counts : null;
  }, []);

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={requested.dateRange}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refresh}
      dialogs={
        <>
          {bulk === null ? null : (
            <BulkDecideDialog
              endpoint={`${API_ACTIVITY_REQUESTS}/bulk`}
              action={bulk.action}
              rows={bulk.rows.map(({ id, version }) => ({ id, version }))}
              title={t(`bulk.dialog.${bulk.action}.title`, { count: bulk.rows.length })}
              body={t(`bulk.dialog.${bulk.action}.body`, { count: bulk.rows.length })}
              confirm={t(`bulk.dialog.${bulk.action}.confirm`, { count: bulk.rows.length })}
              confirmVariant={bulk.action === 'approve' ? 'primary' : 'destructive-solid'}
              ready={bulk.action === 'approve' || bulkReason.trim() !== ''}
              extraBody={bulkReason.trim() === '' ? {} : { reason: bulkReason.trim() }}
              reasonText={(reason, count) => {
                // Message keys cannot hold dots: `conflict.stale` is `conflict_stale`.
                const key = `bulk.reason.${reason.replaceAll('.', '_')}`;
                return t.has(key) ? t(key, { count }) : null;
              }}
              csrfToken={csrfToken}
              fields={
                <TextAreaField
                  name="reason"
                  label={bulk.action === 'approve' ? t('reason-optional') : t('reason')}
                  help={bulk.action === 'approve' ? t('reason-approve-help') : t('reason-help')}
                  rows={3}
                  value={bulkReason}
                  maxLength={REASON_MAX}
                  dir="auto"
                  counter={`${[...bulkReason].length} / ${REASON_MAX}`}
                  onChange={(event) => setBulkReason(event.target.value)}
                />
              }
              onClose={() => setBulk(null)}
              onFinished={() => setRefresh((value) => value + 1)}
            />
          )}
          <RequestDecisionDialog
            row={open?.row ?? null}
            decision={open?.decision ?? null}
            storeName={open === null ? '' : storeOf(open.row)}
            change={open === null ? '' : changeText(open.row)}
            csrfToken={csrfToken}
            onClose={() => setOpen(null)}
            onSettled={(why) => {
              setOpen(null);
              if (why !== undefined) toast.error(t(`error.${why}`));
              setRefresh((value) => value + 1);
            }}
          />
        </>
      }
    />
  );
}
