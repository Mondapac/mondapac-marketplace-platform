'use client';

import { Icon, useDesktop } from '@mondapac/ui';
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
  const all: { key: StepKey; at: string | null }[] = [
    { key: 'paid', at: order.paidAt },
    { key: 'accepted', at: order.acceptedAt },
    { key: 'ready', at: order.readyAt },
    { key: 'shipped', at: order.shippedAt },
    { key: 'delivered', at: order.deliveredAt },
  ];
  return order.deliveryMethod === 'pickup' ? all.filter((step) => step.key !== 'shipped') : all;
}

/**
 * Where the order is: Paid, Accepted, Ready, Shipped, Delivered. The last step with a time is the
 * current one. A phone shows one line ("Step 2 of 5 · Accepted"). Not shown for a cancelled order.
 */
export function OrderSteps({ order }: { readonly order: SellerOrderView }) {
  const t = useTranslations('orders.steps');
  const locale = useLocale();
  const zone = useTimeZone();
  const desktop = useDesktop();
  const steps = orderSteps(order);
  // The last step that has a time, not the count of them, so a gap never lights the wrong step.
  const current = Math.max(0, steps.map((step) => step.at !== null).lastIndexOf(true));
  const pickup = order.deliveryMethod === 'pickup';
  const label = (key: StepKey) => (pickup && key === 'delivered' ? t('collected') : t(key));
  if (!desktop) {
    return (
      <p data-testid="order-steps-phone" className="text-sm font-medium text-fg">
        {t('phone', {
          n: current + 1,
          total: steps.length,
          name: label(steps[current]?.key ?? 'paid'),
        })}
      </p>
    );
  }
  return (
    <ol
      aria-label={t('label')}
      data-testid="order-steps"
      className="grid w-full gap-2"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((step, index) => {
        const reached = step.at !== null;
        const isCurrent = index === current;
        return (
          <li key={step.key} aria-current={isCurrent ? 'step' : undefined} className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs ${
                  reached ? 'bg-success-fg text-surface' : 'border border-line-control bg-muted'
                } ${isCurrent ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : ''}`}
              >
                {reached ? <Icon name="check" /> : index + 1}
              </span>
              <span
                aria-hidden="true"
                className={`h-0.5 flex-1 rounded-full ${
                  index < current ? 'bg-success-fg' : 'bg-muted'
                } ${index === steps.length - 1 ? 'invisible' : ''}`}
              />
            </div>
            <p className={`mt-1 text-sm ${isCurrent ? 'font-semibold text-fg' : 'text-fg-muted'}`}>
              {label(step.key)}
              <span className="sr-only">{reached ? t('done') : t('pending')}</span>
            </p>
            <p className="text-xs text-fg-muted">
              {step.at === null ? '' : shortInstant(step.at, locale, zone)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
