import {
  InvoiceNoteSheet,
  InvoiceSheet,
  type Invoice,
  type InvoiceSheetLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { DocumentActions } from './document-actions.tsx';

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
    sellerWithheld: t('seller-withheld'),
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
 * The invoices of an order, one per seller, laid out to print: each starts a sheet of its own
 * (tax 3.1), and after each the notes of its refunds (tax 3.2). The links of the order page's Documents card lead to a seller's part by its id.
 */
export function OrderInvoicesView({
  orderId,
  invoices,
}: {
  readonly orderId: string;
  /** At least one. */
  readonly invoices: readonly Invoice[];
}) {
  const t = useTranslations('orders.invoice');
  const labels = useInvoiceLabels();
  const locale = useLocale();
  const refunded = invoices.some((invoice) => invoice.notes.length > 0);
  const many = invoices.length > 1 || refunded;
  const name = invoices[0]!.reference.replace(/-\d+$/u, '');
  return (
    <div className="print-only-document flex flex-col gap-4">
      <DocumentActions
        backHref={`/orders/${orderId}`}
        backLabel={t('back')}
        printLabel={t('print')}
        pdfLabel={t('pdf')}
        fileName={t('file-name', { reference: name })}
        {...(many ? { title: t(refunded ? 'with-notes-title' : 'many-title') } : {})}
      />
      {invoices.map((invoice) => (
        <div
          key={invoice.invoiceId}
          id={invoice.sellerOrderId}
          className="scroll-mt-20 print:break-after-page print:last:break-after-auto"
        >
          <InvoiceSheet
            invoice={invoice}
            labels={labels}
            locale={locale}
            heading={many ? 'h2' : 'h1'}
          />
          {invoice.notes.map((note) => (
            <div key={note.noteId} className="mt-4 print:mt-0 print:break-before-page">
              <InvoiceNoteSheet invoice={invoice} note={note} labels={labels} locale={locale} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
