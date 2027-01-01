'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  CARD_TABLE,
  DataList,
  useDesktop,
  toast,
  PageHeader,
  QuantityBadge,
} from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { AcceptBar, AcceptStrip } from './accept-strip.tsx';
import { LinePhoto } from './line-photo.tsx';
import { OrderNotes } from './order-notes.tsx';
import { OrderSteps } from './order-steps.tsx';
import { OrderTimeline } from './order-timeline.tsx';
import { RejectDialog } from './reject-dialog.tsx';
import { UnavailableDialog } from './unavailable-dialog.tsx';
import { callApi } from '../api/client.ts';
import { ordersAnswered } from '../notifications/orders-answered.ts';
import { DisputeNotice } from '../disputes/dispute-notice.tsx';
import type { OwnDispute } from '../disputes/types.ts';
import { formatInstant, shortInstant, windowRange } from '../catalog/format.ts';
import { productThumbSrc } from '../catalog/product-thumb.ts';
import { formatMinor } from '../price/money.ts';
import { orderProblemOf } from './errors.ts';
import { PickupHandover } from './pickup-handover.tsx';
import { shortId, statusOf, TONE } from './status.ts';
import {
  isPositive,
  remainingUnits,
  type ActivityEvent,
  type SellerNote,
  type SellerOrderView,
  packingSlipAvailable,
} from './types.ts';

/**
 * One paid order on its own page: summary, its lines with product names, the totals and the
 * fulfilment. The shop's one action is "Mark ready": it tells Mondapac the order is packed. The
 * shop never picks a courier, a method or a provider; the customer's method is shown for
 * information, and the shipment details appear once the platform's courier has picked it up.
 */
export function OrderDetail({
  initial,
  marketId = '',
  csrfToken,
  canMarkReady,
  canDeliver,
  canConfirmPickup = false,
  dispute = null,
  supportEmail = '',
  canMarkUnavailable = false,
  canNote = false,
  notes = null,
  activity = null,
  showExtras = false,
  hasInvoice = false,
}: {
  readonly initial: SellerOrderView;
  /** The panel's Market, for the product photo addresses; empty shows the package tile. */
  readonly marketId?: string;
  readonly csrfToken: string;
  readonly canMarkReady: boolean;
  readonly canDeliver: boolean;
  readonly canConfirmPickup?: boolean;
  /** The dispute that holds or held this order: a notice shows near the top. */
  readonly dispute?: OwnDispute | null;
  /** Where "Contact us" on that notice writes to. */
  readonly supportEmail?: string;
  /** "Mark unavailable" (a protected key: the step-up dialog may ask for a code). */
  readonly canMarkUnavailable?: boolean;
  /** The role holds `ordering.seller-order.note`: the note form shows. */
  readonly canNote?: boolean;
  /** The shop's notes on this order; null when they could not be read. */
  readonly notes?: readonly SellerNote[] | null;
  /** The order timeline; null when it could not be read. */
  readonly activity?: readonly ActivityEvent[] | null;
  /** The page loads notes and the timeline (the order page does; a bare test mount does not). */
  readonly showExtras?: boolean;
  /** An invoice was issued for this order: a link opens its printable page. */
  readonly hasInvoice?: boolean;
}) {
  const t = useTranslations('orders');
  const desktop = useDesktop();
  const locale = useLocale();
  const zone = useTimeZone();
  const [order, setOrder] = useState(initial);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [justMarked, setJustMarked] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  // The page is read again after a refund or a note: the new answer replaces the old order.
  useEffect(() => setOrder(initial), [initial]);
  const busy = useRef(false);
  const hintId = useId();
  const doneRef = useRef<HTMLDivElement>(null);
  // The button unmounts once the order is ready; focus moves to the result so it is announced and
  // keyboard focus is not dropped back to the top of the page. A layout effect, so focus moves in
  // the same commit that shows the result: a passive effect runs in a later scheduler task, and on
  // a busy machine anything that reads the page right after the commit (a screen reader, a test)
  // finds focus lost on <body>.
  useLayoutEffect(() => {
    if (justMarked) doneRef.current?.focus();
  }, [justMarked]);
  const money = (amount: { amount: string; currency: string }) =>
    formatMinor(amount.amount, amount.currency, locale);

  /** One step at a time; the answer is the new state of this order. */
  async function step(action: 'accept' | 'ready' | 'deliver') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<SellerOrderView>(
      'POST',
      `ordering/seller/orders/${order.sellerOrderId}/${action}`,
      {},
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setOrder(result.body);
      if (action === 'accept') ordersAnswered();
      if (action === 'ready') setJustMarked(true);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(orderProblemOf(result.failure));
  }

  /** The reference the seller reads out to support; a failed copy is told, never silent. */
  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      toast.success(t('copy-id-done'));
    } catch {
      toast.error(t('copy-id-failed'));
    }
  }

  const windowText =
    order.deliveryMethod === 'scheduled' &&
    order.deliveryWindowStart !== null &&
    order.deliveryWindowEnd !== null
      ? windowRange(order.deliveryWindowStart, order.deliveryWindowEnd, locale, zone)
      : null;
  const reference = order.reference;
  // The card shows only when it has something to say: delivered orders and shipped orders the
  // person cannot deliver would leave it empty.
  const cancelled = order.cancelledAt !== null;
  const delay =
    cancelled || order.fulfilment === 'delivered' ? null : (order.deliveryDelay ?? null);
  const awaiting = !cancelled && order.fulfilment === 'to-ship' && order.acceptedAt === null;
  // The strip (with Accept and Reject) shows while the order waits and has a deadline.
  const strip = awaiting && order.acceptBy !== null;
  const nextStepVisible =
    !cancelled &&
    (order.fulfilment === 'to-ship' || (order.fulfilment === 'shipped' && canDeliver));
  const count = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  const canUnavailable =
    canMarkUnavailable &&
    !cancelled &&
    order.acceptedAt !== null &&
    order.fulfilment === 'to-ship' &&
    order.readyAt === null &&
    order.lines.some((entry) => remainingUnits(order, entry.lineId) > 0);
  const lineHead = (col: 'item' | 'quantity' | 'unit' | 'amount') => t(`line.col.${col}`);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-start gap-2">
        <BackLink href="/orders" label={t('back')} />
        <PageHeader
          className="w-full"
          title={t('detail-title', { id: reference })}
          badges={
            <>
              {strip ? null : (
                <Badge tone={TONE[statusOf(order)]}>{t(`status.${statusOf(order)}`)}</Badge>
              )}
            </>
          }
          actions={
            <>
              <Button variant="secondary" onClick={() => void copyReference()}>
                {t('copy-id')}
              </Button>
              {packingSlipAvailable(order) ? (
                <a
                  href={`/orders/${order.sellerOrderId}/packing-slip`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex items-center rounded-md border border-line-control bg-surface px-3 py-2 text-sm font-medium text-fg hover:bg-muted"
                >
                  {t('slip.open')}
                </a>
              ) : null}
              {hasInvoice ? (
                <a
                  href={`/orders/${order.sellerOrderId}/invoice`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex items-center rounded-md border border-line-control bg-surface px-3 py-2 text-sm font-medium text-fg hover:bg-muted"
                >
                  {t('invoice.open')}
                </a>
              ) : null}
            </>
          }
        />
        <p className="text-sm text-fg-muted">
          {t('paid-line', { when: formatInstant(order.paidAt, locale, zone) })}
          {' · '}
          {t('items-count', { count })}
        </p>
      </div>
      {cancelled ? null : <OrderSteps order={order} />}
      {delay === null ? null : (
        <Banner tone="attention">
          {t('late', { when: formatInstant(delay.estimatedArrivalAt, locale, delay.zone) })}
        </Banner>
      )}
      <DisputeNotice dispute={dispute} supportEmail={supportEmail} reference={reference} />
      {cancelled ? (
        <Banner tone="info">
          {t(`cancelled-notice.${order.cancelKind ?? 'admin'}`)}
          {order.cancelKind === 'seller-rejected' && order.rejectReason !== null
            ? ` ${t('reject.reason-given', { reason: t(`reject.reasons.${order.rejectReason}`) })}`
            : ''}
        </Banner>
      ) : null}
      {strip && order.acceptBy !== null ? (
        <>
          <AcceptStrip
            acceptBy={order.acceptBy}
            windowStart={order.paidAt}
            problem={problem}
            pending={pending}
            canAccept={canMarkReady}
            canReject={canMarkUnavailable}
            showButtons={desktop}
            onAccept={() => void step('accept')}
            onReject={() => setRejectOpen(true)}
          />
          {desktop ? null : (
            <AcceptBar
              pending={pending}
              canAccept={canMarkReady}
              canReject={canMarkUnavailable}
              onAccept={() => void step('accept')}
              onReject={() => setRejectOpen(true)}
            />
          )}
        </>
      ) : null}
      <div
        className={`grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start ${strip && !desktop ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))] md:pb-24' : ''}`}
      >
        <div className="flex min-w-0 flex-col gap-6">
          {nextStepVisible ? (
            <Card title={t('next-step')}>
              {awaiting ? (
                <>
                  {strip || problem === null ? null : (
                    <Banner tone="critical">{t(`error.${problem}`)}</Banner>
                  )}
                  <p className="text-sm text-balance text-fg-muted">{t('accept.hint')}</p>
                  {strip ? null : (
                    <>
                      {canMarkReady || canMarkUnavailable ? (
                        <div className="flex flex-wrap gap-2">
                          {canMarkReady ? (
                            <Button loading={pending} onClick={() => void step('accept')}>
                              {t('accept.submit')}
                            </Button>
                          ) : null}
                          {canMarkUnavailable ? (
                            <Button
                              variant="destructive"
                              disabled={pending}
                              onClick={() => setRejectOpen(true)}
                            >
                              {t('reject.open')}
                            </Button>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-sm text-fg-muted">{t('accept.not-allowed')}</p>
                      )}
                    </>
                  )}
                </>
              ) : null}
              {!awaiting && order.fulfilment === 'to-ship' && order.readyAt === null ? (
                canMarkReady ? (
                  <>
                    {problem === null ? null : (
                      <Banner tone="critical">{t(`error.${problem}`)}</Banner>
                    )}
                    <p id={hintId} className="text-sm text-balance text-fg-muted">
                      {t(order.deliveryMethod === 'pickup' ? 'ready.hint-pickup' : 'ready.hint')}
                    </p>
                    <div>
                      <Button
                        aria-describedby={hintId}
                        loading={pending}
                        onClick={() => void step('ready')}
                      >
                        {t('ready.submit')}
                      </Button>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-fg-muted">{t('not-ready')}</p>
                )
              ) : null}
              {order.fulfilment === 'to-ship' && order.readyAt !== null ? (
                <div
                  ref={doneRef}
                  role="status"
                  tabIndex={-1}
                  className="flex flex-col gap-2 text-sm text-fg-muted outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <p className="text-fg">
                    {t('ready.done', { when: shortInstant(order.readyAt, locale, zone) })}
                  </p>
                  <p>
                    {order.deliveryMethod === 'pickup'
                      ? t('ready.pickup')
                      : t(order.deliveryAttention === null ? 'ready.arranged' : 'ready.attention')}
                  </p>
                  {order.deliveryMethod === 'pickup' && order.collectBy != null ? (
                    <p>
                      {t('ready.collect-by', { when: shortInstant(order.collectBy, locale, zone) })}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {order.deliveryMethod === 'pickup' &&
              order.fulfilment === 'to-ship' &&
              order.readyAt !== null &&
              canConfirmPickup &&
              order.pickup != null ? (
                <PickupHandover
                  sellerOrderId={order.sellerOrderId}
                  csrfToken={csrfToken}
                  status={order.pickup}
                  onCollected={(collected) => {
                    setOrder(collected);
                    toast.success(
                      t('pickup.collected', {
                        when: shortInstant(collected.deliveredAt ?? collected.paidAt, locale, zone),
                      }),
                    );
                  }}
                  onStatus={(pickup) => setOrder((current) => ({ ...current, pickup }))}
                />
              ) : null}
              {order.fulfilment === 'shipped' && canDeliver ? (
                <>
                  {problem === null ? null : (
                    <Banner tone="critical">{t(`error.${problem}`)}</Banner>
                  )}
                  <div>
                    <Button
                      variant="secondary"
                      loading={pending}
                      onClick={() => void step('deliver')}
                    >
                      {t('deliver')}
                    </Button>
                  </div>
                </>
              ) : null}
            </Card>
          ) : null}
          {awaiting ? (
            <RejectDialog
              open={rejectOpen}
              onClose={() => setRejectOpen(false)}
              order={order}
              csrfToken={csrfToken}
            />
          ) : null}
          {canUnavailable ? (
            <Card title={t('unavailable.card')}>
              <p className="text-sm text-balance text-fg-muted">{t('unavailable.hint')}</p>
              <div>
                <Button variant="destructive" onClick={() => setUnavailableOpen(true)}>
                  {t('unavailable.open')}
                </Button>
              </div>
              <UnavailableDialog
                open={unavailableOpen}
                onClose={() => setUnavailableOpen(false)}
                order={order}
                csrfToken={csrfToken}
              />
            </Card>
          ) : null}
          <Card title={t('lines')} flush>
            <div className="relative overflow-x-auto">
              <table className={`${CARD_TABLE.table} lg:table-fixed`}>
                <caption className="sr-only">{t('lines')}</caption>
                <colgroup className="max-lg:hidden">
                  <col />
                  <col className="w-20" />
                  <col className="w-28" />
                  <col className="w-28" />
                </colgroup>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    <th scope="col" className="px-5 py-3 font-medium">
                      {lineHead('item')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">
                      {lineHead('quantity')}
                    </th>
                    <th scope="col" className="px-4 py-3 text-end font-medium">
                      {lineHead('unit')}
                    </th>
                    <th scope="col" className="px-5 py-3 text-end font-medium">
                      {lineHead('amount')}
                    </th>
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {order.lines.map((line) => {
                    const name = line.productName?.trim() ?? '';
                    const variant = line.variantLabel?.trim() ?? '';
                    const photoSrc = (l: typeof line, size: 'thumb' | 'medium') =>
                      marketId === '' || !l.productId
                        ? null
                        : productThumbSrc(
                            marketId,
                            {
                              productId: l.productId,
                              // The photo is the published one: the public image route.
                              scope: 'PLATFORM',
                              primaryImageId: l.primaryImageId ?? null,
                            },
                            size,
                          );
                    return (
                      <tr key={line.lineId} className={CARD_TABLE.row}>
                        <td className={`${CARD_TABLE.cell} break-words lg:px-5`}>
                          <div className="flex min-w-0 items-center gap-3">
                            <LinePhoto
                              thumb={photoSrc(line, 'thumb')}
                              medium={photoSrc(line, 'medium')}
                              name={
                                name === ''
                                  ? t('line.fallback', { id: shortId(line.offerId) })
                                  : name
                              }
                            />
                            <div className="min-w-0 font-medium text-fg">
                              {name === ''
                                ? t('line.fallback', { id: shortId(line.offerId) })
                                : name}
                              {variant !== '' ? ` · ${variant}` : ''}
                            </div>
                          </div>
                        </td>
                        <td
                          className={`${CARD_TABLE.cell} tabular-nums max-lg:hidden lg:text-end lg:align-middle`}
                        >
                          <QuantityBadge quantity={line.quantity} />
                        </td>
                        <td
                          className={`${CARD_TABLE.cell} tabular-nums max-lg:hidden lg:text-end lg:align-middle`}
                        >
                          {money(line.unitPrice)}
                        </td>
                        <td
                          className={`${CARD_TABLE.corner} font-medium tabular-nums lg:px-5 lg:text-end lg:align-middle`}
                        >
                          {money(line.lineAmount)}
                          {isPositive(line.discount) ? (
                            <span className="block text-xs font-normal text-fg-muted">
                              {t('line.discount', { amount: money(line.discount) })}
                            </span>
                          ) : null}
                        </td>
                        {/* Phones: quantity and unit price on one line under the name. */}
                        <td className="text-fg-muted max-lg:col-span-2 lg:hidden">
                          {line.quantity > 1 ? (
                            <>
                              <QuantityBadge quantity={line.quantity} />{' '}
                              {t('line.each', { price: money(line.unitPrice) })}
                            </>
                          ) : (
                            t('line.qty-price', {
                              quantity: line.quantity,
                              price: money(line.unitPrice),
                            })
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="flex justify-end">
            <div className="w-full lg:max-w-sm">
              <Card title={t('totals')}>
                <DataList
                  variant="totals"
                  missing={t('not-given')}
                  rows={[
                    { label: t('subtotal'), value: money(order.subtotal) },
                    ...(isPositive(order.discount)
                      ? [{ label: t('discount'), value: `−${money(order.discount)}` }]
                      : []),
                    {
                      label: t('delivery'),
                      value:
                        order.shipping.amount === '0' ? t('delivery-free') : money(order.shipping),
                    },
                    ...(isPositive(order.shippingDiscount)
                      ? [
                          {
                            label: t('delivery-discount'),
                            value: `−${money(order.shippingDiscount)}`,
                          },
                        ]
                      : []),
                    { label: t('total'), value: money(order.total), emphasis: true },
                  ]}
                />
              </Card>
            </div>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {order.customer === undefined ? null : (
            <Card title={t('customer.title')}>
              <div className="flex flex-col gap-3">
                {order.customer === null ? (
                  <p className="text-sm text-fg-muted">{t('customer.pending')}</p>
                ) : (
                  <DataList
                    variant="stacked"
                    missing={t('not-given')}
                    rows={[
                      {
                        label: t('customer.code'),
                        value: <span className="font-mono">{order.customer.code}</span>,
                      },
                      { label: t('customer.first-name'), value: order.customer.firstName },
                    ]}
                  />
                )}
                <p className="text-xs text-fg-muted">
                  {t(order.deliveryMethod === 'pickup' ? 'customer.hint-pickup' : 'customer.hint')}
                </p>
              </div>
            </Card>
          )}
          <Card title={t('fulfilment')}>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-3">
                <div>
                  <p className="text-xs text-fg-muted">{t('method.label')}</p>
                  <p className="text-base font-medium text-fg">
                    {t(`method.${order.deliveryMethod}`)}
                  </p>
                </div>
                {windowText === null ? null : (
                  <div>
                    <p className="text-xs text-fg-muted">{t('method.window-label')}</p>
                    <p className="text-base font-medium text-fg">{windowText}</p>
                  </div>
                )}
              </div>
              {order.fulfilment === 'to-ship' && order.deliveredAt === null ? null : (
                <DataList
                  variant="stacked"
                  missing={t('not-given')}
                  rows={[
                    ...(order.fulfilment === 'to-ship' || order.deliveryMethod === 'pickup'
                      ? []
                      : [
                          { label: t('ship.carrier'), value: order.carrier },
                          {
                            label: t('ship.tracking'),
                            value:
                              order.trackingRef === null ? null : (
                                <span className="break-all">{order.trackingRef}</span>
                              ),
                          },
                          {
                            label: t('shipped-on'),
                            value:
                              order.shippedAt === null
                                ? null
                                : shortInstant(order.shippedAt, locale, zone),
                          },
                        ]),
                    ...(order.deliveredAt === null
                      ? []
                      : [
                          {
                            label: t('delivered-on'),
                            value: shortInstant(order.deliveredAt, locale, zone),
                          },
                        ]),
                  ]}
                />
              )}
            </div>
          </Card>
          {showExtras ? (
            <>
              <OrderNotes
                sellerOrderId={order.sellerOrderId}
                notes={notes}
                canWrite={canNote}
                csrfToken={csrfToken}
              />
              <OrderTimeline events={activity} />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
