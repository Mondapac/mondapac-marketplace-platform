'use client';

import {
  Badge,
  Icon,
  SuperTable,
  type BadgeTone,
  type MenuItem,
  type RowSelectionState,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatInstantInZone, shortInstantInZone } from '../../shared/format.ts';
import { known } from '../../sellers/format.ts';
import { FallbackId } from '../../orders/fallback-id.tsx';
import { EmptyWord, MoneyCell, OrderLink, StoreCell, TimeCell } from '../cells.tsx';
import { CustomerCell } from '../customer-cell.tsx';
import { MONEY_COLUMNS, type OptionalColumn } from './shipments-columns.ts';
import {
  CANCEL_KINDS,
  DELIVERY_ATTENTIONS,
  CARRIER_PROGRESS,
  REJECT_REASONS,
  DELIVERY_METHODS,
  STAGES,
  type Scope,
  type ShipmentRow,
} from './shipments-types.ts';
import { useListWords } from './shipments-t.ts';
import { windowParts } from './shipments-window.ts';
import { useCourierStatus, useValueWords } from '../../shared/code-words.ts';

const STAGE_TONE: Record<string, BadgeTone> = {
  'awaiting-acceptance': 'attention',
  'to-prepare': 'attention',
  ready: 'info',
  shipped: 'info',
  delivered: 'success',
  cancelled: 'neutral',
  refunded: 'neutral',
};

/**
 * Who cancelled it, and the seller's reason after a reject ("Rejected by seller: Store closed").
 * Null when the row is not cancelled.
 */
function useCancelledBy(row: ShipmentRow): string | null {
  const t = useTranslations('shipments');
  if (row.cancelKind === null) return null;
  const kind = known(row.cancelKind, CANCEL_KINDS);
  if (kind === 'unknown') return t('cancel-kind.unknown');
  if (kind !== 'seller-rejected' || row.rejectReason === null) return t(`cancel-kind.${kind}`);
  const reason = known(row.rejectReason, REJECT_REASONS);
  return t('cancelled-reason', {
    kind: t(`cancel-kind.${kind}`),
    reason: t(`reject-reason.${reason}`),
  });
}

/**
 * The seller's deadline to answer, while the order waits for it: the time, and a critical badge
 * once the deadline has passed (the platform cancels at its next run). Nothing otherwise.
 */
function AcceptByLine({ row, zone }: { readonly row: ShipmentRow; readonly zone: string }) {
  const t = useTranslations('shipments');
  const locale = useLocale();
  if (row.stage !== 'awaiting-acceptance' || row.acceptBy === null) return null;
  const past = new Date(row.acceptBy).getTime() <= Date.now();
  const time = shortInstantInZone(row.acceptBy, locale, zone, true);
  return past ? (
    <Badge tone="critical">
      <Icon name="alert-triangle" />
      {t('accept-by.past', { time })}
    </Badge>
  ) : (
    <span className="text-sm whitespace-nowrap text-fg-muted">
      {t('accept-by.until', { time })}
    </span>
  );
}

/**
 * A ready pickup's "cancelled if not collected by": the time, and a critical badge once it has
 * passed (the platform cancels at its next run). Nothing when no automatic cancel applies.
 */
function CollectByLine({ row, zone }: { readonly row: ShipmentRow; readonly zone: string }) {
  const t = useTranslations('shipments');
  const locale = useLocale();
  if (row.stage !== 'ready' || row.collectBy === null) return null;
  const past = new Date(row.collectBy).getTime() <= Date.now();
  const time = shortInstantInZone(row.collectBy, locale, zone, true);
  return past ? (
    <Badge tone="critical">
      <Icon name="alert-triangle" />
      {t('collect-by.past', { time })}
    </Badge>
  ) : (
    <span className="text-sm whitespace-nowrap text-fg-muted">
      {t('collect-by.until', { time })}
    </span>
  );
}

/**
 * The stage as a badge, and under it the delivery problem when there is one, the seller's
 * deadline while it waits for the seller, the buyer's while a pickup waits, or who cancelled it.
 */
function StageCell({
  row,
  zone,
  scope,
}: {
  readonly row: ShipmentRow;
  readonly zone: string;
  readonly scope: Scope;
}) {
  const t = useListWords(scope);
  const to = useTranslations('orders.detail.attention');
  const stage = known(row.stage, STAGES);
  const problem = row.deliveryAttention;
  const code = problem === null ? null : known(problem, DELIVERY_ATTENTIONS);
  const cancelledBy = useCancelledBy(row);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={STAGE_TONE[stage] ?? 'neutral'}>{t(`stage.${stage}`)}</Badge>
      <AcceptByLine row={row} zone={zone} />
      <CollectByLine row={row} zone={zone} />
      {stage === 'cancelled' && cancelledBy !== null ? (
        <span className="text-sm text-fg-muted">{cancelledBy}</span>
      ) : null}
      {row.costOverCap ? (
        <span title={t('cost-over-cap-title')}>
          <Badge tone="attention">{t('problem.cost-over-cap')}</Badge>
        </span>
      ) : null}
      {code === null ? null : (
        <span title={to(code === 'unknown' ? 'other' : code)}>
          <Badge tone="critical">
            <Icon name="alert-triangle" />
            {t(`problem.${code}`)}
          </Badge>
        </span>
      )}
    </div>
  );
}

function DeliveryCell({ row, zone }: { readonly row: ShipmentRow; readonly zone: string }) {
  const t = useTranslations('shipments');
  const to = useTranslations('orders');
  const locale = useLocale();
  const method = known(row.deliveryMethod, DELIVERY_METHODS);
  const window =
    method === 'scheduled' && row.deliveryWindow !== null
      ? windowParts(row.deliveryWindow, locale, zone)
      : null;
  return (
    <div className="min-w-0">
      <div>{to(`delivery-method.${method}`)}</div>
      {window === null ? null : (
        <div className="text-sm whitespace-nowrap text-fg-muted">
          {t('window', { start: window.start, end: window.end })}
        </div>
      )}
    </div>
  );
}

/** Carrier, the tracking reference under it; the words for none depend on how it travels. */
function CarrierCell({ row }: { readonly row: ShipmentRow }) {
  const t = useTranslations('shipments');
  const carrier = row.carrier?.trim() ?? '';
  const tracking = row.trackingRef?.trim() ?? '';
  if (carrier === '' && tracking === '') {
    if (row.deliveryMethod === 'pickup') return <EmptyWord>{t('carrier.pickup')}</EmptyWord>;
    // Nothing was shipped (a row refunded before shipping included): "Not shipped yet", whatever
    // its fulfilment value says. A shipped or delivered row without a carrier was not recorded.
    const neverShipped =
      row.shippedAt === null && row.stage !== 'shipped' && row.stage !== 'delivered';
    return <EmptyWord>{neverShipped ? t('carrier.not-shipped') : t('not-recorded')}</EmptyWord>;
  }
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      {carrier === '' ? null : <div title={carrier}>{carrier}</div>}
      {tracking === '' ? null : (
        <div className="text-sm text-fg-muted" title={tracking}>
          {tracking}
        </div>
      )}
    </div>
  );
}

/** When it was cancelled and who did; "Not cancelled" otherwise. */
function CancelledCell({ row, zone }: { readonly row: ShipmentRow; readonly zone: string }) {
  const t = useTranslations('shipments');
  const cancelledBy = useCancelledBy(row);
  if (row.cancelledAt === null) return <EmptyWord>{t('not-cancelled')}</EmptyWord>;
  return (
    <div className="min-w-0">
      <TimeCell at={row.cancelledAt} zone={zone} />
      {cancelledBy === null ? null : <div className="text-sm text-fg-muted">{cancelledBy}</div>}
    </div>
  );
}

const PROGRESS_TONE: Record<string, BadgeTone> = {
  booked: 'neutral',
  'picked-up': 'info',
  delivered: 'success',
  exception: 'critical',
  cancelled: 'neutral',
};

/**
 * What the carrier booking reports: the progress as a badge, then (each only when there is
 * something to say) the proof marker, the carrier's own code, when it was recorded and the fleet
 * when it differs from the row's. Advisory: it can disagree with the Stage, and both show as given.
 */
function CarrierProgressCell({
  row,
  available,
  zone,
}: {
  readonly row: ShipmentRow;
  readonly available: boolean;
  readonly zone: string;
}) {
  const t = useTranslations('shipments.carrier-progress');
  const statusOf = useCourierStatus();
  const wordOf = useValueWords();
  const locale = useLocale();
  if (!available) {
    return (
      <EmptyWord>
        <span title={t('not-available-title')}>{t('not-available')}</span>
      </EmptyWord>
    );
  }
  const progress = row.carrierProgress;
  if (progress === null) {
    return (
      <>
        <EmptyWord>
          <span aria-hidden="true">{'\u2014'}</span>
        </EmptyWord>
        <span className="sr-only">{t('none-sr')}</span>
      </>
    );
  }
  const state = known(progress.progress, CARRIER_PROGRESS);
  const status = progress.carrierStatus?.trim() ?? '';
  const delay = progress.delay ?? null;
  const fleet = progress.fleet.trim();
  const showFleet = fleet !== '' && fleet !== (row.fleet?.trim() ?? null);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <span title={t('advisory')}>
        <Badge tone={PROGRESS_TONE[state] ?? 'neutral'}>
          {state === 'exception' ? <Icon name="alert-triangle" /> : null}
          {t(`label.${state}`)}
        </Badge>
      </span>
      {delay === null ? null : (
        <>
          <span title={t('late-title')}>
            <Badge tone="attention">
              <Icon name="clock" />
              {t('late')}
            </Badge>
          </span>
          <span className="text-sm text-fg-muted">
            {t('late-new-time', {
              time: formatInstantInZone(delay.estimatedArrivalAt, locale, delay.zone),
            })}
          </span>
        </>
      )}
      {progress.proofOfDelivery ? (
        <span className="text-sm text-fg-muted">
          <Icon name="check" /> {t('proof')}
        </span>
      ) : null}
      {status === '' ? null : (
        <span className="text-sm text-fg-muted [overflow-wrap:anywhere]" title={status}>
          {statusOf(status)}
        </span>
      )}
      <span className="text-sm whitespace-nowrap text-fg-muted">
        {t('updated', { time: shortInstantInZone(progress.updatedAt, locale, zone, true) })}
      </span>
      {showFleet ? (
        <span className="text-sm text-fg-muted [overflow-wrap:anywhere]" title={fleet}>
          {t('booked-on', { fleet: wordOf(fleet) ?? fleet })}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The shipments of one page, from one column definition (`SuperTable`): a box to select the row,
 * the order reference, the stage, then the columns the admin chose in their order, and the row
 * Actions menu last. From 1024 px a table; below it each shipment is a card with labelled lines
 * (the reference as its title, the stage in its corner). Times are in `zone`, the viewer's own zone (named in the Help
 * panel and the account menu, not on the page); money is in each row's own currency.
 */
export function ShipmentsTable({
  rows,
  columns,
  zone,
  carrierProgressAvailable,
  selection,
  empty,
  skeletonRows,
  actions,
  scope = 'courier',
}: {
  /** Which list the table is in: Pickups has its own words (Collected, its title). */
  readonly scope?: Scope;
  readonly rows: readonly ShipmentRow[];
  readonly columns: readonly OptionalColumn[];
  readonly zone: string;
  /** False when the carrier progress of the page could not be loaded. */
  readonly carrierProgressAvailable: boolean;
  readonly selection: RowSelectionState;
  /** Shown in place of the rows when there are none, under the column headers. */
  readonly empty?: ReactNode;
  /** The first load: this many skeleton rows in place of `rows` and `empty`. */
  readonly skeletonRows?: number;
  /** The Actions menu of a row; a row with no items has none. */
  readonly actions: (row: ShipmentRow) => readonly MenuItem[];
}) {
  const wordOf = useValueWords();
  const t = useListWords(scope);
  const content = (column: OptionalColumn, row: ShipmentRow): ReactNode => {
    switch (column) {
      case 'store':
        return (
          <div className="min-w-28">
            <StoreCell storeName={row.storeName} sellerId={row.sellerId} />
          </div>
        );
      case 'customer':
        return (
          <div className="min-w-40">
            <CustomerCell customer={row.customer} accountId={row.accountId} />
          </div>
        );
      case 'paid':
        return <TimeCell at={row.paidAt} zone={zone} />;
      case 'delivery':
        return <DeliveryCell row={row} zone={zone} />;
      case 'carrier':
        return <CarrierCell row={row} />;
      case 'carrier-progress':
        return <CarrierProgressCell row={row} available={carrierProgressAvailable} zone={zone} />;
      case 'total':
        return <MoneyCell money={row.total} strong />;
      case 'ready':
        return <TimeCell at={row.readyAt} zone={zone} empty={t('not-yet')} />;
      case 'shipped':
        return <TimeCell at={row.shippedAt} zone={zone} empty={t('not-yet')} />;
      case 'delivered':
        return <TimeCell at={row.deliveredAt} zone={zone} empty={t('not-yet')} />;
      case 'fleet':
        return row.fleet === null || row.fleet === '' ? (
          <EmptyWord>{t('not-recorded')}</EmptyWord>
        ) : (
          <span className="break-words" title={row.fleet}>
            {wordOf(row.fleet) ?? row.fleet}
          </span>
        );
      case 'fee':
        return <MoneyCell money={row.shipping} />;
      case 'refunded':
        return <MoneyCell money={row.refunded} zeroWord={t('none')} />;
      case 'seller-order':
        return <FallbackId id={row.sellerOrderId} label={row.reference} />;
      case 'accept-by':
        return <TimeCell at={row.acceptBy} zone={zone} empty={t('accept-by.none')} />;
      case 'collect-by':
        return <TimeCell at={row.collectBy} zone={zone} empty={t('collect-by.none')} />;
      case 'cancelled':
        return <CancelledCell row={row} zone={zone} />;
    }
  };

  const defs: SuperColumn<ShipmentRow>[] = [
    {
      id: 'order',
      header: t('col.order'),
      primary: true,
      cell: (row) => <OrderLink orderId={row.orderId} reference={row.reference} />,
    },
    {
      id: 'stage',
      header: t('col.stage'),
      corner: true,
      cell: (row) => <StageCell row={row} zone={zone} scope={scope} />,
    },
    ...columns.map((column): SuperColumn<ShipmentRow> => ({
      id: column,
      header: t(`col.${column}`),
      numeric: MONEY_COLUMNS.includes(column),
      ...(column === 'paid' ||
      column === 'ready' ||
      column === 'shipped' ||
      column === 'delivered' ||
      column === 'accept-by' ||
      column === 'collect-by'
        ? { skeleton: 'date' as const }
        : {}),
      cell: (row) => content(column, row),
    })),
  ];

  return (
    <SuperTable<ShipmentRow>
      caption={t('title')}
      rows={rows}
      rowId={(row) => row.sellerOrderId}
      rowName={(row) => t('row-name', { id: row.reference })}
      columns={defs}
      rowLink={{
        href: (row) => `/orders/${encodeURIComponent(row.orderId)}`,
        primaryHasLink: true,
      }}
      selection={{
        state: selection,
        labels: {
          page: t('select.page'),
          pageShort: t('select.page-short'),
          row: (name) => t('select.row', { name }),
        },
      }}
      actions={{
        header: t('actions.header'),
        label: (name) => t('actions.for', { name }),
        items: actions,
      }}
      empty={empty}
      {...(skeletonRows === undefined ? {} : { skeletonRows })}
      minWidthClass={
        columns.length > 9
          ? 'lg:min-w-480'
          : columns.length > 5
            ? 'lg:min-w-360'
            : columns.length > 3
              ? 'lg:min-w-300'
              : 'lg:min-w-240'
      }
    />
  );
}
