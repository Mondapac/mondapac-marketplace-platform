import { PageHeader } from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../pricing/format.ts';
import { known } from '../sellers/format.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { DocumentActions } from './document-actions.tsx';
import {
  DELIVERY_METHODS,
  isPositive,
  type Money,
  type OrderCustomer,
  type SellerPart,
} from './types.ts';

/** The order document of the API (presentation/documents.dto.ts OrderDocumentBody). */
export interface OrderDocument {
  readonly kind: string;
  readonly documentNumber: string | null;
  readonly orderId: string;
  /** The order's reference (`MP-7K3D-9QXA`). */
  readonly reference: string;
  readonly paidAt: string;
  readonly parts: readonly {
    readonly sellerId: string;
    readonly lines: readonly {
      readonly lineId: string;
      readonly variantId: string;
      readonly quantity: number;
      readonly unitPrice: Money;
      readonly lineAmount: Money;
      readonly discount: Money;
      readonly taxInclusive: boolean;
      readonly tax: Money | null;
    }[];
    readonly subtotal: Money;
    readonly discount: Money;
    readonly shipping: Money;
    readonly shippingDiscount: Money;
    readonly tax: Money | null;
    readonly total: Money;
  }[];
  readonly total: Money;
  /** How the order was paid, two parts of the total; absent from an older API. */
  readonly payment?: { readonly storeCredit: Money; readonly card: Money } | null;
  readonly tax: Money | null;
}

const isZero = (money: Money): boolean => !isPositive(money);

/**
 * The order confirmation of a paid order, laid out to print (order detail, Documents). Built only
 * from the values frozen at placement; product and store names, the buyer and the delivery come
 * from the admin order itself. Times are on the Market's clock. It is not a tax invoice: numbering,
 * the payment method and the seller's business details are not built (AG-11).
 */
export function OrderDocumentView({
  document,
  parts,
  customer,
  zone,
  collectBy = {},
}: {
  readonly document: OrderDocument;
  /** The order's seller parts, for store and product names and the delivery; empty when unknown. */
  readonly parts: readonly SellerPart[];
  /** The buyer; null without the customer-view key, undefined when the order did not load. */
  readonly customer?: OrderCustomer | null;
  /** The Market's IANA time zone. */
  readonly zone: string;
  /** A ready pickup's collect-by time, by seller order id (the orders list's `collectBy`). */
  readonly collectBy?: Readonly<Record<string, string | null>>;
}) {
  const t = useTranslations('orders.document');
  const to = useTranslations('orders');
  const locale = useLocale();
  const at = (iso: string) => formatInstantInZone(iso, locale, zone);
  const storeOf = (part: SellerPart | undefined, sellerId: string) =>
    part?.storeName?.trim() || to('detail.seller', { id: shortId(sellerId) });
  const deliveryOf = (part: SellerPart): string => {
    const method = to(`delivery-method.${known(part.deliveryMethod, DELIVERY_METHODS)}`);
    const deadline = collectBy[part.sellerOrderId] ?? null;
    if (part.deliveryMethod === 'pickup' && deadline !== null) {
      return t('collect-by', { method, at: at(deadline) });
    }
    if (part.deliveryWindowStart !== null && part.deliveryWindowEnd !== null) {
      return t('window', {
        method,
        from: at(part.deliveryWindowStart),
        to: at(part.deliveryWindowEnd),
      });
    }
    return method;
  };
  const inclusive = document.parts.every((part) => part.lines.every((line) => line.taxInclusive));
  return (
    <article className="print-only-document flex flex-col gap-4">
      <DocumentActions
        backHref={`/orders/${document.orderId}`}
        backLabel={t('back')}
        printLabel={t('print')}
        pdfLabel={t('pdf')}
        fileName={t('file-name', { reference: document.reference })}
      />
      <header className="flex flex-col gap-1">
        <PageHeader title={t('title')} />
        <p>{to('reference', { id: document.reference })}</p>
        <p className="text-sm text-fg-muted">{t('paid', { at: at(document.paidAt) })}</p>
        <p className="text-sm text-fg-muted">{t('not-invoice')}</p>
      </header>
      {customer === undefined ? null : (
        <section
          aria-labelledby="document-buyer"
          className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
        >
          <h2 id="document-buyer" className="font-semibold">
            {t('buyer')}
          </h2>
          <dl className="grid grid-cols-1 gap-x-3 gap-y-1 text-sm sm:grid-cols-[8rem_1fr]">
            {customer === null ? (
              <dd className="text-fg-muted sm:col-span-2">{t('buyer-hidden')}</dd>
            ) : (
              <>
                <dt className="text-fg-muted">{t('buyer-name')}</dt>
                <dd className="break-words">{customer.displayName?.trim() || t('no-name')}</dd>
                <dt className="text-fg-muted">{t('buyer-email')}</dt>
                <dd className="break-all">
                  <bdi>{customer.email}</bdi>
                </dd>
              </>
            )}
            {parts.length === 0 ? null : (
              <>
                <dt className="text-fg-muted">{t('delivery')}</dt>
                <dd>
                  {parts.length === 1 ? (
                    deliveryOf(parts[0]!)
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {parts.map((part) => (
                        <li key={part.sellerOrderId} className="break-words">
                          {t('part-delivery', {
                            store: storeOf(part, part.sellerId),
                            delivery: deliveryOf(part),
                          })}
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </>
            )}
          </dl>
        </section>
      )}
      {document.parts.map((section) => {
        const part = parts.find((each) => each.sellerId === section.sellerId);
        const names = new Map(part?.lines.map((line) => [line.lineId, line.productName]) ?? []);
        const freePickup = part?.deliveryMethod === 'pickup' && isZero(section.shipping);
        return (
          <section
            key={section.sellerId}
            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4"
          >
            <h2 className="font-semibold">{storeOf(part, section.sellerId)}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-fg-muted">
                    <th className="py-1 text-start font-medium">{t('item')}</th>
                    <th className="py-1 text-end rtl:text-start font-medium">{t('quantity')}</th>
                    <th className="py-1 text-end rtl:text-start font-medium">{t('unit-price')}</th>
                    <th className="py-1 text-end rtl:text-start font-medium">{t('amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {section.lines.map((line) => (
                    <tr key={line.lineId} className="border-t border-line-row">
                      <td className="py-1 break-words">
                        {names.get(line.lineId)?.trim() || t('item')}
                      </td>
                      <td className="py-1 text-end rtl:text-start tabular-nums">{line.quantity}</td>
                      <td className="py-1 text-end rtl:text-start tabular-nums">
                        {formatMoney(line.unitPrice, locale)}
                      </td>
                      <td className="py-1 text-end rtl:text-start tabular-nums">
                        {formatMoney(line.lineAmount, locale)}
                        {isPositive(line.discount) ? (
                          <span className="block text-fg-muted">
                            {t('discount')} {ltr(`−${formatMoney(line.discount, locale)}`, locale)}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-2 text-sm">
              <dt className="text-fg-muted">{to('field.subtotal')}</dt>
              <dd className="text-end rtl:text-start tabular-nums">
                {formatMoney(section.subtotal, locale)}
              </dd>
              {isPositive(section.discount) ? (
                <>
                  <dt className="text-fg-muted">{to('field.discount')}</dt>
                  <dd className="text-end rtl:text-start tabular-nums">
                    {ltr(`−${formatMoney(section.discount, locale)}`, locale)}
                  </dd>
                </>
              ) : null}
              <dt className="text-fg-muted">{to('field.shipping')}</dt>
              <dd className="text-end rtl:text-start tabular-nums">
                {freePickup ? t('pickup-free') : formatMoney(section.shipping, locale)}
              </dd>
              {isPositive(section.shippingDiscount) ? (
                <>
                  <dt className="text-fg-muted">{to('field.shipping-discount')}</dt>
                  <dd className="text-end rtl:text-start tabular-nums">
                    {ltr(`−${formatMoney(section.shippingDiscount, locale)}`, locale)}
                  </dd>
                </>
              ) : null}
              <dt className="font-semibold">{to('field.part-total')}</dt>
              <dd className="text-end rtl:text-start font-semibold tabular-nums">
                {formatMoney(section.total, locale)}
              </dd>
            </dl>
          </section>
        );
      })}
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-3">
        <dt className="font-semibold">{to('field.total')}</dt>
        <dd className="text-end rtl:text-start font-semibold tabular-nums">
          {formatMoney(document.total, locale)}
        </dd>
        {document.payment && isPositive(document.payment.storeCredit) ? (
          <>
            <dt className="text-sm">{to('field.store-credit')}</dt>
            <dd className="text-end rtl:text-start text-sm tabular-nums">
              {formatMoney(document.payment.storeCredit, locale)}
            </dd>
            {isPositive(document.payment.card) ? (
              <>
                <dt className="text-sm">{to('field.card')}</dt>
                <dd className="text-end rtl:text-start text-sm tabular-nums">
                  {formatMoney(document.payment.card, locale)}
                </dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt className="text-sm text-fg-muted">{t(inclusive ? 'gst-included' : 'gst-added')}</dt>
        <dd className="text-end rtl:text-start text-sm text-fg-muted tabular-nums">
          {document.tax === null ? to('tax.not-recorded') : formatMoney(document.tax, locale)}
        </dd>
      </dl>
    </article>
  );
}
