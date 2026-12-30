'use client';

import {
  BackLink,
  Button,
  CommissionInvoiceSheet,
  CommissionNoteSheet,
  PageHeader,
  type CommissionInvoice,
  type CommissionInvoiceLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortId } from '../../orders/status.ts';

function useCommissionInvoiceLabels(): CommissionInvoiceLabels {
  const t = useTranslations('payouts.invoice');
  const rated = (rate: string | null) => ({
    known: rate === null ? 'no' : 'yes',
    rate: rate ?? '',
  });
  return {
    title: t('title'),
    number: t('number'),
    issued: t('issued'),
    payout: t('payout'),
    from: t('from'),
    to: t('to'),
    businessNumber: (scheme) => t('business-number', { scheme }),
    namesRemoved: t('names-removed'),
    item: t('item'),
    amount: t('amount'),
    commission: (rate) => t('commission', rated(rate)),
    commissionReturned: (rate) => t('commission-returned', rated(rate)),
    tax: (rate) => t('gst', { rate }),
    taxReturned: (rate) => t('gst-returned', { rate }),
    about: ({ kind, basis, count, goods }) => {
      if (kind === 'return') {
        return t(basis === 'earlier' ? 'about.returned-earlier' : 'about.returned', {
          count,
          goods,
        });
      }
      return t(basis === 'outside' ? 'about.outside' : 'about.payout', { count, goods });
    },
    totalWithoutTax: t('total-without-gst'),
    totalTax: t('total-gst'),
    totalWithTax: t('total-with-gst'),
    settled: t('settled'),
    note: {
      title: t('note.title'),
      number: t('note.number'),
      invoice: t('note.invoice'),
      order: t('note.order'),
      explanation: (invoice, amount) => t('note.explanation', { invoice, amount }),
      commission: t('note.commission'),
      tax: t('note.gst'),
      total: t('note.total'),
      settled: t('note.settled'),
    },
  };
}

/**
 * Mondapac's tax invoice for the commission of one payout, laid out to print, and after it the notes of
 * later refunds, each on a sheet of its own (tax 3.5). The printed page shows the documents only.
 */
export function CommissionInvoiceView({ invoice }: { readonly invoice: CommissionInvoice }) {
  const t = useTranslations('payouts.invoice');
  const labels = useCommissionInvoiceLabels();
  const locale = useLocale();
  const { notes, noteCount } = invoice;
  const alone = notes.length === 0;
  const print = <Button onClick={() => window.print()}>{t('print')}</Button>;
  const back = <BackLink href={`/earnings/payouts/${invoice.payoutId}`} label={t('back')} />;
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 bg-surface p-6 text-fg print:max-w-none print:p-0">
      {alone ? (
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          {back}
          {print}
        </div>
      ) : (
        <div className="flex flex-col gap-3 print:hidden">
          {back}
          <PageHeader title={t('with-notes-title')} actions={print} />
          {noteCount > notes.length ? (
            <p className="text-sm text-fg-muted">
              {t('newest-notes', { shown: notes.length, count: noteCount })}
            </p>
          ) : null}
        </div>
      )}
      <CommissionInvoiceSheet
        invoice={invoice}
        payoutLabel={shortId(invoice.payoutId)}
        labels={labels}
        locale={locale}
        heading={alone ? 'h1' : 'h2'}
      />
      {notes.map((note) => (
        <div key={note.noteId} className="print:break-before-page">
          <CommissionNoteSheet invoice={invoice} note={note} labels={labels} locale={locale} />
        </div>
      ))}
    </main>
  );
}
