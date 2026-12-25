import { Badge, Card } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { formatInstant } from '../catalog/format.ts';
import { shortId } from '../orders/status.ts';
import { DisputeHelp } from './dispute-help.tsx';
import type { OwnDispute } from './types.ts';

/** The card's place on Earnings: the dashboard's dispute task opens the page here. */
export const DISPUTED_ORDERS_ANCHOR = 'disputed-orders';

/**
 * The orders a payment dispute holds now, each linking to its order, with what we ask of the
 * seller and how to contact us. Absent when none is open.
 */
export function DisputedOrders({
  disputes,
  supportEmail = '',
}: {
  readonly disputes: readonly OwnDispute[];
  readonly supportEmail?: string;
}) {
  const t = useTranslations('disputes');
  const locale = useLocale();
  const zone = useTimeZone();
  const open = disputes.filter((dispute) => dispute.open);
  if (open.length === 0) return null;
  return (
    <div id={DISPUTED_ORDERS_ANCHOR} className="scroll-mt-4">
      <Card title={t('card.title')}>
        <p className="text-sm text-fg-muted">{t('held')}</p>
        <ul className="flex flex-col divide-y divide-line-row">
          {open.map((dispute) => (
            <li
              key={dispute.sellerOrderId}
              className="flex flex-col gap-1 py-3 text-sm first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <a
                  className="text-base font-medium text-link underline"
                  href={`/orders/${dispute.sellerOrderId}`}
                >
                  {t('card.order', { id: shortId(dispute.sellerOrderId) })}
                </a>
                <Badge tone="critical">{t('badge')}</Badge>
              </div>
              <p className="text-fg-muted">
                {t('card.since', { when: formatInstant(dispute.since, locale, zone) })}
              </p>
              <DisputeHelp dispute={dispute} supportEmail={supportEmail} />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
