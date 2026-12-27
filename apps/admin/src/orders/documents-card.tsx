import { Badge, Card, LinkButton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../pricing/format.ts';
import type { DocumentRow } from '../sales/invoices/invoices-types.ts';
import { formatInstantInZone } from '../shared/format.ts';
import type { AdminOrderDetail } from './types.ts';

/** The order's documents as GET ordering/admin/documents lists them, both kinds. */
export interface OrderDocuments {
  /** One per paid seller order. */
  readonly confirmations: readonly DocumentRow[];
  /** One per succeeded refund. */
  readonly creditNotes: readonly DocumentRow[];
}

const ACTION =
  'inline-flex min-h-12 items-center text-sm font-medium text-link hover:underline md:min-h-0';

/**
 * Every document of the order: the order confirmation of each paid seller order (View opens the
 * printable page, Download PDF opens it with the print dialog), the invoice that was issued for it
 * (tax 3.1), and the credit note of each succeeded refund, which has no printable copy yet. A
 * document that is not issued yet (an unpaid order, a refund still waiting for Stripe) is greyed
 * with what issues it; an invoice is not announced before it exists. The list comes from the
 * Invoices route filtered to this order; when it did not load, the card says so and still offers
 * the order confirmation of a paid order.
 */
export function DocumentsCard({
  order,
  documents,
  zone,
}: {
  readonly order: AdminOrderDetail;
  /** Null when the list did not load. */
  readonly documents: OrderDocuments | null;
  /** The Market's IANA time zone. */
  readonly zone: string;
}) {
  const t = useTranslations('orders.documents');
  const locale = useLocale();
  const paid = order.status === 'confirmed' && order.confirmedAt !== null;
  const page = `/orders/${order.orderId}/document`;
  if (documents === null) {
    return (
      <Card title={t('title')}>
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-fg-muted">{t('unavailable')}</p>
          {paid ? (
            <LinkButton variant="secondary" href={page}>
              {t('confirmation')}
            </LinkButton>
          ) : null}
        </div>
      </Card>
    );
  }
  const issued = (at: string) => t('issued-at', { at: formatInstantInZone(at, locale, zone) });
  const waiting = order.refunds.filter(
    (refund) => refund.state === 'pending' && refund.creditNoteId === null,
  );
  const confirmations = [...documents.confirmations].sort((a, b) =>
    a.reference.localeCompare(b.reference),
  );
  return (
    <Card title={t('title')}>
      <ul className="flex flex-col divide-y divide-line-row">
        {confirmations.map((row) => (
          <Item
            key={row.documentId}
            title={t('confirmation')}
            meta={[row.reference, row.storeName?.trim() || null, issued(row.issuedAt)]}
            status={<Badge tone="success">{t('status.issued')}</Badge>}
          >
            <a
              className={ACTION}
              href={page}
              aria-label={t('view-label', { reference: row.reference })}
            >
              {t('view')}
            </a>
            <a
              className={ACTION}
              href={`${page}?print=1`}
              aria-label={t('pdf-label', { reference: row.reference })}
            >
              {t('pdf')}
            </a>
          </Item>
        ))}
        {confirmations.map((row) =>
          row.documentNumber === null ? null : (
            <Item
              key={`${row.documentId}-invoice`}
              title={t('invoice')}
              meta={[row.documentNumber, row.reference, row.storeName?.trim() || null]}
              status={<Badge tone="success">{t('status.issued')}</Badge>}
            >
              <a
                className={ACTION}
                href={`/orders/${order.orderId}/invoices#${row.sellerOrderId}`}
                aria-label={t('invoice-view-label', {
                  number: row.documentNumber,
                  reference: row.reference,
                })}
              >
                {t('view')}
              </a>
            </Item>
          ),
        )}
        {confirmations.length === 0 ? (
          <Item
            title={t('confirmation')}
            meta={[t(order.status === 'pending-payment' ? 'when-paid' : 'never-paid')]}
            status={<Badge tone="neutral">{t('status.not-issued')}</Badge>}
            muted
          />
        ) : null}
        {documents.creditNotes.map((row) => (
          <Item
            key={row.documentId}
            title={t('credit-note')}
            meta={[row.reference, formatMoney(row.total, locale), issued(row.issuedAt)]}
            status={<Badge tone="success">{t('status.issued')}</Badge>}
          >
            <span className="text-sm text-fg-muted">{t('no-copy')}</span>
          </Item>
        ))}
        {waiting.map((refund) => (
          <Item
            key={refund.refundId}
            title={t('credit-note')}
            meta={[formatMoney(refund.amount, locale), t('when-refunded')]}
            status={<Badge tone="neutral">{t('status.not-issued')}</Badge>}
            muted
          />
        ))}
      </ul>
    </Card>
  );
}

function Item({
  title,
  meta,
  status,
  muted = false,
  children,
}: {
  readonly title: string;
  readonly meta: readonly (string | null)[];
  readonly status: React.ReactNode;
  /** Not issued yet: greyed. */
  readonly muted?: boolean;
  readonly children?: React.ReactNode;
}) {
  return (
    <li className={`flex flex-col gap-1 py-3 first:pt-0 last:pb-0 ${muted ? 'opacity-70' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <span className={`font-medium ${muted ? 'text-fg-muted' : ''}`}>
          <bdi>{title}</bdi>
        </span>
        {status}
      </div>
      <span className="text-sm text-fg-muted break-words">
        {meta.filter((part) => part !== null).join(' · ')}
      </span>
      {children === undefined ? null : (
        <div className="flex flex-wrap items-center gap-x-4">{children}</div>
      )}
    </li>
  );
}
