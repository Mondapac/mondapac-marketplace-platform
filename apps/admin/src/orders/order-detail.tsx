'use client';

import {
  BackLink,
  Badge,
  Banner,
  Card,
  DataList,
  EmailText,
  LinkButton,
  PhotoZoom,
  QuantityBadge,
  buildOrderSteps,
  currentOrderStep,
  OrderStepBar,
  type BadgeTone,
  type DataListRow,
  PageHeader,
} from '@mondapac/ui';
import { isolate, ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { auditOfRecord, AuditRecordLink } from '../activity-log/audit-link.tsx';
import { formatMoney } from '../pricing/format.ts';
import { known } from '../sellers/format.ts';
import { useInstant, useShortInstant } from '../shared/panel-zone.tsx';
import { numberFormat } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import { CopyIdButton } from './copy-id-button.tsx';
import { CopyOrderId } from './copy-order-id.tsx';
import { DocumentsCard, type OrderDocuments } from './documents-card.tsx';
import { NotesCard } from './notes-card.tsx';
import { backHrefOf, type CustomerOrigin } from './order-href.ts';
import { OrderMoreMenu, RefundButton } from './order-actions.tsx';
import { linePhotoSrc } from './line-photo.ts';
import { DeliveryCheckButton } from './delivery-check-action.tsx';
import { DeliveryRebookButton } from './delivery-rebook-action.tsx';
import { PickupCodeButton } from './pickup-code-action.tsx';
import { DeliverySection } from './delivery-section.tsx';
import { FallbackId } from './fallback-id.tsx';
import { orderEvents, type OrderEvent } from './order-activity.ts';
import { displayStatusOf, FulfilmentBadge, OrderStatusBadge } from './status-badge.tsx';
import {
  CANCEL_REASONS,
  DELIVERY_METHODS,
  isPositive,
  LOSS_BEARERS,
  PAYMENT_STATES,
  REFUND_REASONS,
  REFUND_STATES,
  type AdminNote,
  type AdminOrder,
  type AdminOrderDetail,
  type OrderDelivery,
  type OrderLine,
  type Refund,
  type SellerPart,
} from './types.ts';

/**
 * One order for support and oversight. The main column follows the money and the goods: each
 * seller's part, then the payment with its refunds. The side column holds who ordered, what has
 * happened, the documents and the internal notes. With ordering.order.refund the More menu cancels
 * and refunds the whole order while no seller has started, and each seller's card refunds that
 * part (order detail decision 1).
 */
export function OrderDetail({
  order,
  canViewCustomer,
  canRefund,
  canReissuePickupCode = false,
  canCheckDelivery = false,
  canRebookDelivery = false,
  auditLog = false,
  canNote,
  notes,
  delivery = null,
  documents = null,
  zone = 'UTC',
  csrfToken,
  from,
  startCancel = false,
}: {
  readonly order: AdminOrderDetail;
  /** Whether the admin holds identity.customer-account.view; tells "hidden" from "failed to load". */
  readonly canViewCustomer: boolean;
  /** ordering.order.refund: Cancel and refund, and Refund… per seller order. */
  readonly canRefund: boolean;
  /** The admin holds ordering.order.pickup-code-reissue (BUG-016). */
  readonly canReissuePickupCode?: boolean;
  /** The admin holds ordering.order.delivery-check (Fulfilment phase 6). */
  readonly canCheckDelivery?: boolean;
  /** The admin holds ordering.order.delivery-rebook (Fulfilment phase 6). */
  readonly canRebookDelivery?: boolean;
  /** security.audit-log.view: the links to the Audit log. */
  readonly auditLog?: boolean;
  /** ordering.order.note: add an internal note. */
  readonly canNote: boolean;
  /** The internal notes; null when they did not load. */
  readonly notes: readonly AdminNote[] | null;
  /** The courier of each part; null when the route failed to load (the section says so). */
  readonly delivery?: OrderDelivery | null;
  /** The order's documents (Invoices route); null when they did not load. */
  readonly documents?: OrderDocuments | null;
  /** The Market's IANA time zone, for the documents' issue times. */
  readonly zone?: string;
  readonly csrfToken: string;
  /** The customer page tab the order was opened from; Back returns there. */
  readonly from?: CustomerOrigin;
  /** Opened from the list's "Cancel order…": the cancel dialog opens with the page. */
  readonly startCancel?: boolean;
}) {
  const t = useTranslations('orders');
  const ta = useTranslations('activity-log.link');
  const locale = useLocale();
  const instant = useInstant();
  return (
    <div className="flex flex-col gap-4">
      <BackLink
        href={backHrefOf(from)}
        label={from === undefined ? t('detail.back') : t('detail.back-customer')}
      />
      <header className="flex flex-col gap-2">
        <PageHeader
          title={t('reference', { id: order.reference })}
          actions={
            <>
              {auditLog ? (
                <LinkButton variant="secondary" href={auditOfRecord(order.orderId)}>
                  {ta('open')}
                </LinkButton>
              ) : null}
              <CopyOrderId orderId={order.orderId} />
            </>
          }
          badges={
            <>
              <OrderStatusBadge status={displayStatusOf(order)} />
              <OrderMoreMenu
                order={order}
                canRefund={canRefund}
                csrfToken={csrfToken}
                startOpen={startCancel}
              />
            </>
          }
        />
        <p className="text-sm text-fg-muted">
          {t('detail.meta', {
            placed: instant(order.createdAt),
            sellers: order.sellerOrders.length,
            total: formatMoney(order.total, locale),
          })}
        </p>
      </header>
      {order.cancelReason === null ? null : (
        <Banner tone="info">
          {t('detail.cancelled-banner', {
            reason: t(`cancel-reason.${known(order.cancelReason, CANCEL_REASONS)}`),
          })}
        </Banner>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div id="seller-orders" className="flex min-w-0 scroll-mt-4 flex-col gap-4">
          {order.sellerOrders.length === 0 ? (
            <Banner tone="info">{t('detail.no-parts')}</Banner>
          ) : (
            order.sellerOrders.map((part, index) => (
              <SellerPartCard
                key={part.sellerId}
                part={part}
                paidAt={order.status === 'confirmed' ? order.confirmedAt : null}
                index={index + 1}
                count={order.sellerOrders.length}
                delivery={delivery}
                auditLog={auditLog}
                action={
                  <div className="flex flex-wrap items-start gap-2">
                    <RefundButton
                      order={order}
                      part={part}
                      canRefund={canRefund}
                      csrfToken={csrfToken}
                    />
                    <PickupCodeButton
                      order={order}
                      part={part}
                      canReissue={canReissuePickupCode}
                      csrfToken={csrfToken}
                    />
                    <DeliveryRebookButton
                      order={order}
                      part={part}
                      canRebook={canRebookDelivery}
                      csrfToken={csrfToken}
                    />
                    <DeliveryCheckButton
                      order={order}
                      part={part}
                      canCheck={canCheckDelivery}
                      csrfToken={csrfToken}
                    />
                  </div>
                }
              />
            ))
          )}
          <PaymentCard order={order} auditLog={auditLog} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <CustomerCard order={order} canView={canViewCustomer} />
          <ActivityCard order={order} />
          <DocumentsCard order={order} documents={documents} zone={zone} />
          <div id="notes" className="scroll-mt-4">
            <NotesCard
              orderId={order.orderId}
              notes={notes}
              canWrite={canNote}
              csrfToken={csrfToken}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Store credit paid the whole order: it has no payment reference, and never will. */
const paidWithoutCard = (order: AdminOrderDetail): boolean =>
  order.storeCredit !== undefined &&
  isPositive(order.storeCredit) &&
  order.cardAmount !== undefined &&
  !isPositive(order.cardAmount);

function PaymentCard({
  order,
  auditLog,
}: {
  readonly order: AdminOrderDetail;
  readonly auditLog: boolean;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const instant = useInstant();
  const rows: readonly DataListRow[] = [
    {
      label: t('field.payment'),
      value: t(`payment.${known(order.paymentState, PAYMENT_STATES)}`),
    },
    {
      label: t('field.paid'),
      value: order.confirmedAt && instant(order.confirmedAt),
    },
    ...(order.cancelledAt === null
      ? []
      : [{ label: t('field.cancelled'), value: instant(order.cancelledAt) }]),
    ...(order.payBy === null ? [] : [{ label: t('field.pay-by'), value: instant(order.payBy) }]),
    {
      label: t('field.payment-intent'),
      value: order.paymentIntentId ? (
        <span className="break-all">{order.paymentIntentId}</span>
      ) : paidWithoutCard(order) ? (
        t('field.no-card')
      ) : (
        order.paymentIntentId
      ),
    },
    {
      label: t('field.tax'),
      value: order.tax === null ? t('tax.not-recorded') : formatMoney(order.tax, locale),
    },
    {
      label: t('field.tax-strategy'),
      value:
        order.tax === null ? null : order.taxStrategyId === null ? (
          t('tax.built-in')
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1">
            {t('tax.custom')}
            <CopyIdButton id={order.taxStrategyId} label={t('detail.copy-tax-strategy-id')} />
          </span>
        ),
    },
    { label: t('field.total'), value: formatMoney(order.total, locale) },
    ...(order.storeCredit !== undefined &&
    order.cardAmount !== undefined &&
    isPositive(order.storeCredit)
      ? [
          { label: t('field.store-credit'), value: formatMoney(order.storeCredit, locale) },
          ...(isPositive(order.cardAmount)
            ? [{ label: t('field.card'), value: formatMoney(order.cardAmount, locale) }]
            : []),
        ]
      : []),
  ];
  return (
    <Card title={t('detail.payment')}>
      <DataList rows={rows} missing={t('none')} />
      <RefundList order={order} auditLog={auditLog} />
    </Card>
  );
}

/** The refunds of the order, newest first, with the seller order each gave back from. */
function RefundList({
  order,
  auditLog,
}: {
  readonly order: AdminOrderDetail;
  readonly auditLog: boolean;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-3">
      <h3 className="font-semibold">{t('refunds.title')}</h3>
      {order.refunds.length === 0 ? (
        <p className="text-sm text-fg-muted">
          {order.refundsEnabled ? t('refunds.none') : t('refunds.none-disabled')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-row">
          {order.refunds.map((refund) => (
            <RefundRow
              key={refund.refundId}
              order={order}
              refund={refund}
              locale={locale}
              auditLog={auditLog}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

const REFUND_TONE: Readonly<Record<string, BadgeTone>> = {
  pending: 'attention',
  succeeded: 'success',
  failed: 'critical',
};

function RefundRow({
  order,
  refund,
  locale,
  auditLog,
}: {
  readonly order: AdminOrderDetail;
  readonly refund: Refund;
  readonly locale: string;
  readonly auditLog: boolean;
}) {
  const instant = useInstant();
  const t = useTranslations('orders');
  const part = order.sellerOrders.find((each) => each.sellerOrderId === refund.sellerOrderId);
  const seller =
    part === undefined
      ? t('detail.seller', { id: shortId(refund.sellerOrderId) })
      : part.storeName?.trim() || t('detail.seller', { id: shortId(part.sellerId) });
  const units = refund.lines.reduce((sum, line) => sum + line.quantity, 0);
  const credit =
    refund.storeCredit !== undefined && isPositive(refund.storeCredit) ? refund.storeCredit : null;
  const state = known(refund.state, REFUND_STATES);
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-medium">
          <span>{seller}</span>
          <Badge tone={REFUND_TONE[refund.state] ?? 'neutral'}>
            {t(`refund-state.${state === 'pending' && credit !== null ? 'pending-credit' : state}`)}
          </Badge>
        </div>
        <div className="text-sm text-fg-muted">
          {t(`actions.refund-reason.${known(refund.reason, REFUND_REASONS)}`)}
          {' · '}
          {t('refunds.units', { units })}
          {refund.shipping === null ? '' : ` · ${t('refunds.with-shipping')}`}
          {credit === null
            ? ''
            : ` · ${t('refunds.store-credit', { amount: formatMoney(credit, locale) })}`}
          {' · '}
          {t(`refunds.loss.${known(refund.lossBearer, LOSS_BEARERS)}`)}
          {' · '}
          {instant(refund.requestedAt)}
        </div>
        {auditLog ? (
          <AuditRecordLink
            id={refund.refundId}
            of={t('detail.audit-refund', { seller, when: instant(refund.requestedAt) })}
          />
        ) : null}
      </div>
      {refund.state === 'failed' ? (
        <div className="text-fg-muted tabular-nums">
          <span className="line-through">{formatMoney(refund.amount, locale)}</span>{' '}
          {t('refunds.not-refunded')}
        </div>
      ) : (
        <div className="font-medium tabular-nums">{formatMoney(refund.amount, locale)}</div>
      )}
    </li>
  );
}

function CustomerCard({
  order,
  canView,
}: {
  readonly order: AdminOrder;
  readonly canView: boolean;
}) {
  const t = useTranslations('orders');
  const name = order.customer?.displayName?.trim() || null;
  const rows: readonly DataListRow[] = [
    {
      label: t('field.customer-name'),
      value: (
        <span className="inline-flex flex-wrap items-center gap-1">
          {canView && order.customer !== null ? (
            <a
              className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
              href={`/customers/${encodeURIComponent(order.accountId)}`}
            >
              <bdi>{name ?? t('detail.customer-unnamed')}</bdi>
            </a>
          ) : (
            (name ?? t('none'))
          )}
          {canView ? (
            <CopyIdButton id={order.accountId} label={t('detail.copy-customer-id')} />
          ) : null}
        </span>
      ),
    },
    ...(order.customer === null
      ? []
      : [
          { label: t('field.customer-email'), value: <EmailText address={order.customer.email} /> },
        ]),
  ];
  return (
    <Card title={t('detail.customer')}>
      {order.customer === null ? (
        <p className="text-sm text-fg-muted">
          {t(canView ? 'detail.customer-unavailable' : 'detail.no-customer')}
        </p>
      ) : null}
      <dl className="flex flex-col gap-3">
        {rows.map((row) => (
          <div key={String(row.label)} className="flex min-w-0 flex-col">
            <dt className="text-sm text-fg-muted">{row.label}</dt>
            <dd className="min-w-0 font-medium break-words">{row.value || t('none')}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function ActivityCard({ order }: { readonly order: AdminOrder }) {
  const t = useTranslations('orders');
  const instant = useInstant();
  const events = orderEvents(order);
  return (
    <Card title={t('detail.activity')}>
      <ol className="flex flex-col gap-3">
        {events.map((event, index) => (
          <li key={`${event.kind}-${index}`} className="flex flex-col">
            <span>{eventText(event, t)}</span>
            <span className="text-sm text-fg-muted">{instant(event.at)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function eventText(event: OrderEvent, t: ReturnType<typeof useTranslations>): string {
  if (!('sellerId' in event)) return t(`event.${event.kind}`);
  return t(`event.${event.kind}`, {
    seller: event.storeName?.trim() || t('detail.seller', { id: shortId(event.sellerId) }),
  });
}

/**
 * Where the seller's part is: Paid, Accepted, Ready, Shipped, Delivered (a pickup part ends at
 * Collected, with no Shipped). The last step with a time is the current one; a phone shows one
 * line. The same bar as the seller's order page. Nothing is shown before payment or after a cancel.
 */
function PartSteps({ part, paidAt }: { readonly part: SellerPart; readonly paidAt: string }) {
  const t = useTranslations('orders.steps');
  const shortInstant = useShortInstant();
  const pickup = part.deliveryMethod === 'pickup';
  const delivered = part.deliveredAt !== null || part.fulfilment === 'delivered';
  const shipped = part.shippedAt !== null || part.fulfilment === 'shipped' || delivered;
  // A step the part has reached without a recorded time still lights up, with no time under it.
  const actual: Record<string, string | null> = {
    paid: paidAt,
    accepted: part.acceptedAt,
    ready: part.readyAt,
    shipped: part.shippedAt,
    delivered: part.deliveredAt,
  };
  const steps = buildOrderSteps({
    paidAt,
    acceptedAt: part.acceptedAt,
    readyAt: part.readyAt ?? (shipped ? paidAt : null),
    shippedAt: part.shippedAt ?? (shipped ? paidAt : null),
    deliveredAt: part.deliveredAt ?? (delivered ? paidAt : null),
    pickup,
  });
  const current = currentOrderStep(steps);
  const label = (key: string) => (pickup && key === 'delivered' ? t('collected') : t(key));
  return (
    <OrderStepBar
      ariaLabel={t('label')}
      doneText={t('done')}
      pendingText={t('pending')}
      current={current}
      phoneText={t('phone', {
        n: current + 1,
        total: steps.length,
        name: label(steps[current]?.key ?? 'paid'),
      })}
      steps={steps.map((step) => ({
        key: step.key,
        label: label(step.key),
        reached: step.at !== null,
        when: step.at === null || actual[step.key] === null ? '' : shortInstant(step.at),
      }))}
    />
  );
}

function SellerPartCard({
  part,
  paidAt,
  index,
  count,
  delivery,
  auditLog,
  action,
}: {
  readonly part: SellerPart;
  /** When the order was paid; null while it is not (no steps are shown). */
  readonly paidAt: string | null;
  readonly index: number;
  readonly count: number;
  readonly delivery: OrderDelivery | null;
  readonly auditLog: boolean;
  /** Refund… for this part (rendered by the page with the admin's permission). */
  readonly action: ReactNode;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const instant = useInstant();
  const hasCourier =
    delivery?.parts.some((each) => each.sellerOrderId === part.sellerOrderId) === true;
  const rows: readonly DataListRow[] = [
    {
      label: t('field.seller'),
      value: (
        <span className="inline-flex flex-wrap items-center gap-1">
          <a
            className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
            href={`/sellers/${encodeURIComponent(part.sellerId)}`}
          >
            {part.storeName?.trim() || t('detail.seller', { id: shortId(part.sellerId) })}
          </a>
          <CopyIdButton id={part.sellerId} label={t('detail.copy-seller-id')} />
        </span>
      ),
    },
    {
      label: t('field.fulfilment'),
      value: (
        <FulfilmentBadge
          fulfilment={part.fulfilment}
          cancelled={part.cancelledAt !== null}
          pickup={part.deliveryMethod === 'pickup'}
        />
      ),
    },
    {
      label: t('field.delivery-method'),
      value: t(`delivery-method.${known(part.deliveryMethod, DELIVERY_METHODS)}`),
    },
    ...(part.deliveryWindowStart === null || part.deliveryWindowEnd === null
      ? []
      : [
          {
            label: t('field.delivery-window'),
            value: [part.deliveryWindowStart, part.deliveryWindowEnd]
              .map((at) => isolate(instant(at), locale))
              .join(' \u2013 '),
          },
        ]),
    // The delivery section below holds the carrier and its reference once a courier booking is known.
    ...(hasCourier
      ? []
      : [
          { label: t('field.carrier'), value: part.carrier },
          { label: t('field.tracking'), value: part.trackingRef },
        ]),
  ];
  return (
    <Card title={part.storeName?.trim() || t('detail.seller', { id: shortId(part.sellerId) })}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="text-sm text-fg-muted">{t('detail.part-of', { index, count })}</p>
        {auditLog ? (
          <AuditRecordLink
            id={part.sellerOrderId}
            of={part.storeName?.trim() || t('detail.seller', { id: shortId(part.sellerId) })}
          />
        ) : null}
      </div>
      {part.deliveryAttention === null ? null : (
        <Banner tone="attention">
          <strong>{t('detail.attention.title')}.</strong>{' '}
          {t(`detail.attention.${attentionKey(part.deliveryAttention)}`)}
        </Banner>
      )}
      {paidAt !== null && part.cancelledAt === null ? (
        <PartSteps part={part} paidAt={paidAt} />
      ) : null}
      <DeliverySection part={part} index={index} paid={paidAt !== null} delivery={delivery} />
      <DataList rows={rows} missing={t('none')} />
      <ul className="flex flex-col divide-y divide-line-row border-t border-line">
        {part.lines.map((line) => (
          <LineRow key={line.lineId} line={line} />
        ))}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-3">
        <dt className="text-fg-muted">{t('field.subtotal')}</dt>
        <dd className="text-end rtl:text-start tabular-nums">
          {formatMoney(part.subtotal, locale)}
        </dd>
        {isPositive(part.discount) ? (
          <>
            <dt className="text-fg-muted">{t('field.discount')}</dt>
            <dd className="text-end rtl:text-start tabular-nums">
              {ltr(`−${formatMoney(part.discount, locale)}`, locale)}
            </dd>
          </>
        ) : null}
        <dt className="text-fg-muted">{t('field.shipping')}</dt>
        <dd className="text-end rtl:text-start tabular-nums">
          {formatMoney(part.shipping, locale)}
        </dd>
        {isPositive(part.shippingDiscount) ? (
          <>
            <dt className="text-fg-muted">{t('field.shipping-discount')}</dt>
            <dd className="text-end rtl:text-start tabular-nums">
              {ltr(`−${formatMoney(part.shippingDiscount, locale)}`, locale)}
            </dd>
          </>
        ) : null}
        <dt className="text-fg-muted">{t(`field.${taxLabel(part)}`)}</dt>
        <dd className="text-end rtl:text-start tabular-nums">
          {part.tax === null ? t('tax.not-recorded') : formatMoney(part.tax, locale)}
        </dd>
        <dt className="font-semibold">{t('field.part-total')}</dt>
        <dd className="text-end rtl:text-start font-semibold tabular-nums">
          {formatMoney(part.total, locale)}
        </dd>
      </dl>
      {action}
    </Card>
  );
}

const ATTENTION_KEYS = [
  'no-carrier',
  'carrier-unknown',
  'cancel-unknown',
  'carrier-exception',
  'carrier-cancelled',
] as const;

function attentionKey(value: string): (typeof ATTENTION_KEYS)[number] | 'other' {
  return ATTENTION_KEYS.find((key) => key === value) ?? 'other';
}

/** Whether the part's tax is inside its prices, added on top of them, or a mix of both. */
function taxLabel(part: SellerPart): 'tax-included' | 'tax-added' | 'tax' {
  if (part.lines.every((line) => line.taxInclusive)) return 'tax-included';
  if (part.lines.every((line) => !line.taxInclusive)) return 'tax-added';
  return 'tax';
}

function LineRow({ line }: { readonly line: OrderLine }) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const name = line.productName?.trim() || t('line.fallback', { id: shortId(line.offerId) });
  return (
    <li className="flex items-center justify-between gap-x-4 py-3 first:pt-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <PhotoZoom
          thumb={linePhotoSrc(line, 'thumb')}
          medium={linePhotoSrc(line, 'large')}
          name={name}
          openLabel={t('line.photo-open', { name })}
          closeLabel={t('line.photo-close')}
          failedText={t('line.photo-failed')}
        />
        <div className="min-w-0">
          <div className="font-medium break-words" title={line.variantId}>
            {line.productName?.trim() || <FallbackId id={line.offerId} />}
            {line.variantLabel?.trim() ? ` · ${line.variantLabel}` : ''}
          </div>
          <div className="text-sm text-fg-muted">
            {line.quantity > 1 ? (
              <>
                <QuantityBadge quantity={line.quantity} />{' '}
                {t('line.each', { price: formatMoney(line.unitPrice, locale) })}
              </>
            ) : (
              t('line.quantity', {
                quantity: line.quantity,
                price: formatMoney(line.unitPrice, locale),
              })
            )}
            {line.taxInclusive ? ` · ${t('line.tax-included')}` : ''}
            {line.tax !== null && line.taxRateBps !== null
              ? ` · ${t('line.tax', {
                  rate: numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
                    line.taxRateBps / 10_000,
                  ),
                  amount: formatMoney(line.tax, locale),
                })}`
              : ''}
            {isPositive(line.discount)
              ? ` · ${t('line.discount', { amount: formatMoney(line.discount, locale) })}`
              : ''}
          </div>
        </div>
      </div>
      <div className="shrink-0 font-medium tabular-nums">
        {formatMoney(line.lineAmount, locale)}
      </div>
    </li>
  );
}
