'use client';

import { OrderStepDots, PhotoZoom, buildOrderSteps, currentOrderStep } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { TimeCell } from '../sales/cells.tsx';
import { relativeTimeFormat } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import { FallbackId } from './fallback-id.tsx';
import { linePhotoSrc } from './line-photo.ts';
import type { Tab } from './orders-query.ts';
import {
  deadlineOf,
  fullPartOf,
  inChip,
  leadPart,
  nextStepOf,
  stateOf,
  visibleParts,
} from './part-view.ts';
import type { AdminOrderPart, AdminOrderRow, OrderLine } from './types.ts';

/** The photos shown beside an order before "+N": the first lines of its parts, in order. */
const THUMBS = 2;

/** Items: the first product photos (each opens a bigger one) and how many lines are left. */
export function ItemsCell({ order }: { readonly order: AdminOrderRow }) {
  const t = useTranslations('orders');
  const lines: readonly OrderLine[] = order.sellerOrders.flatMap((part) => part.lines);
  if (lines.length === 0) return <span className="text-fg-muted">{t('none')}</span>;
  const shown = lines.slice(0, THUMBS);
  return (
    // `w-max` and a "+N more" that never wraps: the column is as wide as its photos and the count,
    // so the photos never draw over the Customer column beside it (the table scrolls instead).
    <div className="flex w-max items-center gap-2">
      {shown.map((line) => {
        const name = line.productName?.trim() || t('line.fallback', { id: shortId(line.offerId) });
        return (
          <PhotoZoom
            key={line.lineId}
            thumb={linePhotoSrc(line, 'thumb')}
            medium={linePhotoSrc(line, 'large')}
            name={name}
            openLabel={t('line.photo-open', { name })}
            closeLabel={t('line.photo-close')}
            failedText={t('line.photo-failed')}
          />
        );
      })}
      {lines.length > THUMBS ? (
        <span className="whitespace-nowrap text-sm text-fg-muted">
          {t('items-more', { count: lines.length - THUMBS })}
        </span>
      ) : null}
    </div>
  );
}

function stateWords(
  part: AdminOrderPart,
  t: ReturnType<typeof useTranslations>,
  to: ReturnType<typeof useTranslations>,
): string {
  const state = stateOf(part);
  switch (state.kind) {
    case 'problem':
      return t.has(`problem.${state.code}`) ? t(`problem.${state.code}`) : t('problem.unknown');
    case 'stage':
      // A pickup that was handed over was collected, not delivered.
      return state.stage === 'delivered' && part.deliveryMethod === 'pickup'
        ? to('part-stage.collected')
        : to(`part-stage.${state.stage}`);
    case 'unpaid':
      return to('part-stage.unpaid');
    case 'unknown':
      return to('part-stage.unknown');
  }
}

/**
 * Sellers: one "Store: stage" badge for each part. The part that is the reason for the chip on
 * show is bold; a delivery problem is drawn in the attention colour and is never hidden behind
 * "+N" (a button that shows the rest).
 */
export function SellersCell({ order, tab }: { readonly order: AdminOrderRow; readonly tab: Tab }) {
  const t = useTranslations('orders');
  const ts = useTranslations('orders.part-badge');
  const tp = useTranslations('shipments');
  const [all, setAll] = useState(false);
  if (order.parts.length === 0) {
    // An answer without the parts (an older API): the store names alone.
    return (
      <ul className="flex min-w-44 flex-col gap-1 break-words">
        {order.sellerOrders.map((part) => (
          <li key={part.sellerId} title={part.sellerId}>
            {part.storeName?.trim() || <FallbackId id={part.sellerId} />}
          </li>
        ))}
      </ul>
    );
  }
  const { shown, hidden } = visibleParts(order.parts, tab);
  const list = all ? order.parts : shown;
  return (
    <ul className="flex min-w-44 flex-col gap-1">
      {list.map((part) => {
        const problem = part.deliveryAttention !== null;
        const lit = inChip(part, tab);
        return (
          <li
            key={part.sellerOrderId}
            title={part.reference}
            className={`min-w-0 break-words text-sm ${problem ? 'text-attention-fg' : ''} ${lit ? 'font-semibold' : ''}`}
          >
            {ts('badge', {
              store: part.storeName?.trim() || t('detail.seller', { id: shortId(part.sellerId) }),
              state: stateWords(part, tp, t),
            })}
            {part.costOverCap && !problem ? (
              <span className="text-fg-muted"> · {tp('problem.cost-over-cap')}</span>
            ) : null}
          </li>
        );
      })}
      {hidden.length > 0 ? (
        <li>
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll((value) => !value)}
            className="rounded text-sm text-link underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {all ? ts('less') : ts('more', { count: hidden.length })}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** Next deadline: the soonest accept-by or collect-by of the order, with how far away it is. */
export function DeadlineCell({
  order,
  zone,
  now,
}: {
  readonly order: AdminOrderRow;
  readonly zone: string;
  readonly now: Date;
}) {
  const t = useTranslations('orders.deadline');
  const locale = useLocale();
  const deadline = deadlineOf(order);
  if (deadline === null) return <span className="text-fg-muted">{t('none')}</span>;
  const minutes = Math.round((Date.parse(deadline.at) - now.getTime()) / 60_000);
  const late = minutes < 0;
  const hours = Math.round(Math.abs(minutes) / 60);
  const relative = relativeTimeFormat(locale, { numeric: 'always', style: 'short' });
  const away =
    Math.abs(minutes) < 90
      ? relative.format(minutes, 'minute')
      : Math.abs(minutes) < 48 * 60
        ? relative.format(minutes < 0 ? -hours : hours, 'hour')
        : null;
  return (
    <div className="flex min-w-0 flex-col">
      <span className={late ? 'font-medium text-attention-fg' : ''}>
        {t(deadline.kind)}
        {away === null ? '' : ` ${away}`}
      </span>
      <span className="text-sm text-fg-muted">
        <TimeCell at={deadline.at} zone={zone} />
      </span>
    </div>
  );
}

/** Next step: what the order waits for, read from its lead part. */
export function NextStepCell({ order, tab }: { readonly order: AdminOrderRow; readonly tab: Tab }) {
  const t = useTranslations('orders.next-step');
  const step = nextStepOf(leadPart(order.parts, tab));
  return step === 'none' ? (
    <span className="text-fg-muted">{t('none')}</span>
  ) : (
    <span className={step === 'check-delivery' ? 'font-medium text-attention-fg' : ''}>
      {t(step)}
    </span>
  );
}

/**
 * Steps: the compact step bar of the lead part (Paid, Accepted, Ready, Shipped, Delivered; a
 * pickup ends at Collected). Nothing before payment or after a cancel or a full refund.
 */
export function StepsCell({ order, tab }: { readonly order: AdminOrderRow; readonly tab: Tab }) {
  const t = useTranslations('orders.steps');
  const lead = leadPart(order.parts, tab);
  const part = lead === null ? null : fullPartOf(order, lead);
  const paidAt = order.confirmedAt;
  if (
    lead === null ||
    part === null ||
    paidAt === null ||
    lead.stage === null ||
    lead.stage === 'cancelled' ||
    lead.stage === 'refunded'
  ) {
    return <span className="text-fg-muted">{t('none')}</span>;
  }
  const pickup = part.deliveryMethod === 'pickup';
  const delivered = part.deliveredAt !== null || part.fulfilment === 'delivered';
  const shipped = part.shippedAt !== null || part.fulfilment === 'shipped' || delivered;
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
    <OrderStepDots
      ariaLabel={t('label')}
      doneText={t('done')}
      pendingText={t('pending')}
      current={current}
      text={t('phone', {
        n: current + 1,
        total: steps.length,
        name: label(steps[current]?.key ?? 'paid'),
      })}
      steps={steps.map((step) => ({
        key: step.key,
        label: label(step.key),
        reached: step.at !== null,
        when: '',
      }))}
    />
  );
}
