'use client';

import {
  BackLink,
  Button,
  InvoiceNoteSheet,
  InvoiceSheet,
  PageHeader,
  type Invoice,
  type InvoiceSheetLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';

function useInvoiceLabels(): InvoiceSheetLabels {
  const t = useTranslations('orders.invoice');
  return {
    taxInvoice: t('tax-title'),
    plainInvoice: t('plain-title'),
    number: t('number'),
    issued: t('issued'),
    order: t('order'),
    seller: t('seller'),
    buyer: t('buyer'),
    buyerWithheld: t('buyer-withheld'),
    namesRemoved: t('names-removed'),
    taxNumber: (scheme) => t('tax-number', { scheme }),
    item: t('item'),
    quantity: t('quantity'),
    unitPrice: t('unit-price'),
    discount: t('discount'),
    tax: t('gst'),
    amount: t('amount'),
    total: t('total'),
    totalWithTax: t('total-with-gst'),
    taxIncluded: t('gst-included'),
    platformPaid: t('platform-paid'),
    buyerPaid: t('buyer-paid'),
    notRegistered: t('not-registered'),
    issuedBy: t('issued-by'),
    delivery: (amount) => t('delivery', { amount }),
    note: {
      taxTitle: t('note.tax-title'),
      plainTitle: t('note.plain-title'),
      number: t('note.number'),
      invoice: t('note.invoice'),
      explanation: (invoice, amount) => t('note.explanation', { invoice, amount }),
      platformPaid: t('note.platform-paid'),
      buyerRefunded: t('note.buyer-refunded'),
      delivery: (amount) => t('note.delivery', { amount }),
    },
  };
}

/**
 * The invoice that Mondapac issued in the shop's name for one paid order, laid out to print (tax 3.1),
 * and the notes of its refunds, each on a sheet of its own (tax 3.2). The buyer's name never reaches this
 * page. The printed page shows the documents only.
 */
export function SellerInvoice({ invoice }: { readonly invoice: Invoice }) {
  const t = useTranslations('orders.invoice');
  const labels = useInvoiceLabels();
  const locale = useLocale();
  const { notes } = invoice;
  const print = <Button onClick={() => window.print()}>{t('print')}</Button>;
  const back = <BackLink href={`/orders/${invoice.sellerOrderId}`} label={t('back')} />;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 bg-surface p-6 text-fg print:max-w-none print:p-0">
      {notes.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          {back}
          {print}
        </div>
      ) : (
        <div className="flex flex-col gap-3 print:hidden">
          {back}
          <PageHeader title={t('with-notes-title')} actions={print} />
        </div>
      )}
      <InvoiceSheet
        invoice={invoice}
        labels={labels}
        locale={locale}
        heading={notes.length === 0 ? 'h1' : 'h2'}
      />
      {notes.map((note) => (
        <div key={note.noteId} className="print:break-before-page">
          <InvoiceNoteSheet invoice={invoice} note={note} labels={labels} locale={locale} />
        </div>
      ))}
    </main>
  );
}
