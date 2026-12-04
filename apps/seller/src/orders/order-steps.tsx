'use client';

import { buildOrderSteps, currentOrderStep, OrderStepBar } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { shortInstant } from '../catalog/format.ts';
import type { SellerOrderView } from './types.ts';

type StepKey = 'paid' | 'accepted' | 'ready' | 'shipped' | 'delivered';

/**
 * The steps of an order and when each happened (null: not yet). A pickup order is collected, never
 * shipped, so it has no Shipped step.
 */
export function orderSteps(
  order: Pick<
    SellerOrderView,
    'paidAt' | 'acceptedAt' | 'readyAt' | 'shippedAt' | 'deliveredAt' | 'deliveryMethod'
  >,
): readonly { readonly key: StepKey; readonly at: string | null }[] {
  return buildOrderSteps({ ...order, pickup: order.deliveryMethod === 'pickup' });
}

/**
 * Where the order is: Paid, Accepted, Ready, Shipped, Delivered. The last step with a time is the
 * current one. A phone shows one line ("Step 2 of 5 · Accepted"). Not shown for a cancelled order.
 */
export function OrderSteps({ order }: { readonly order: SellerOrderView }) {
  const t = useTranslations('orders.steps');
  const locale = useLocale();
  const zone = useTimeZone();
  const steps = orderSteps(order);
  const current = currentOrderStep(steps);
  const pickup = order.deliveryMethod === 'pickup';
  const label = (key: StepKey) => (pickup && key === 'delivered' ? t('collected') : t(key));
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
        when: step.at === null ? '' : shortInstant(step.at, locale, zone),
      }))}
    />
  );
}
