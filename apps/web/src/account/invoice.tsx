'use client';

import type { Invoice, InvoiceNote } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';
import { formatMoney } from '../format/money.ts';
import { ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import { AccountFrame, useDay } from './account-area.tsx';
import './invoice.css';

type Money = Invoice['total'];
const isPositive = (value: Money): boolean => Number(value.amount) > 0;

/**
 * The invoices of one order of the buyer, one per seller, laid out to print or to save as a PDF with
 * the browser (tax 3.1), each followed by the notes of its refunds (tax 3.2). `null`: they could not be read.
 */
export function OrderInvoices({
  orderId,
  reference,
  invoices,
}: {
  readonly orderId: string;
  readonly reference: string;
  readonly invoices: readonly Invoice[] | null;
}) {
  const t = useTranslations('account.invoice');
  const locale = useLocale();
  const count = invoices?.length ?? 1;
  const refunded = invoices?.some((invoice) => invoice.notes.length > 0) ?? false;
  return (
    <AccountFrame
      title={t(refunded ? 'title-with-notes' : 'title', {
        count,
        reference: ltr(reference, locale),
      })}
    >
      <div className="ac-acts">
        <Link className="btn ghost" href={`/account/orders/${orderId}`}>
          {t('back')}
        </Link>
        {invoices === null ? null : (
          <button className="btn ghost" type="button" onClick={() => window.print()}>
            {t('print')}
          </button>
        )}
      </div>
      {invoices === null ? (
        <p className="ac-note" role="status">
          <Icon name="info" />
          <span>{t('failed')}</span>
        </p>
      ) : (
        <>
          {count > 1 ? <p className="ac-sub">{t('many')}</p> : null}
          {refunded ? <p className="ac-sub">{t('with-notes')}</p> : null}
          <div className="ac-main inv-paper">
            {invoices.map((invoice) => (
              <Fragment key={invoice.invoiceId}>
                <InvoicePaper invoice={invoice} />
                {invoice.notes.map((note) => (
                  <NotePaper key={note.noteId} invoice={invoice} note={note} />
                ))}
              </Fragment>
            ))}
          </div>
        </>
      )}
    </AccountFrame>
  );
}

function useMoney() {
  const locale = useLocale();
  const money = (value: Money) =>
    formatMoney({ amount: Number(value.amount), currency: value.currency }, locale);
  return { money, less: (value: Money) => ltr(`−${money(value)}`, locale) };
}

/** What an invoice and a note have in common: the title, the numbers and who sold and bought. */
function Paper({
  id,
  title,
  number,
  issuedOn,
  about,
  invoice: { reference, seller, buyer },
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly number: readonly [label: string, value: string];
  readonly issuedOn: string;
  /** The invoice that a note is about. */
  readonly about?: Pick<Invoice, 'documentNumber' | 'issuedOn'>;
  readonly invoice: Pick<Invoice, 'reference' | 'seller' | 'buyer'>;
  readonly children: ReactNode;
}) {
  const t = useTranslations('account.invoice');
  const day = useDay();
  return (
    <section className="ac-card inv" aria-labelledby={`${id} ${id}-number`}>
      <div className="inv-head">
        <h2 id={id}>{title}</h2>
        <dl className="inv-facts">
          <dt>{number[0]}</dt>
          <dd>
            <bdi id={`${id}-number`}>{number[1]}</bdi>
          </dd>
          <dt>{t('issued')}</dt>
          <dd>{day(issuedOn)}</dd>
          {about === undefined ? null : (
            <>
              <dt>{t('note.invoice')}</dt>
              <dd>
                <bdi>{about.documentNumber}</bdi>
                <span className="inv-sub">{day(about.issuedOn)}</span>
              </dd>
            </>
          )}
          <dt>{t('order')}</dt>
          <dd>
            <bdi>{reference}</bdi>
          </dd>
        </dl>
      </div>
      {seller === null ? (
        <p className="ac-sub">{t('names-removed')}</p>
      ) : (
        <div className="inv-people">
          <div>
            <h3>{t('seller')}</h3>
            <p>{seller.legalName}</p>
            {seller.storeName === seller.legalName ? null : (
              <p className="inv-sub">{seller.storeName}</p>
            )}
            {seller.taxNumber === null ? null : (
              <p>
                {t('tax-number', { scheme: seller.taxNumber.scheme })}{' '}
                <bdi>{seller.taxNumber.number}</bdi>
              </p>
            )}
          </div>
          {buyer.name === null ? null : (
            <div>
              <h3>{t('buyer')}</h3>
              <p>{buyer.name}</p>
            </div>
          )}
        </div>
      )}
      {children}
    </section>
  );
}

function InvoicePaper({ invoice }: { readonly invoice: Invoice }) {
  const t = useTranslations('account.invoice');
  const { money, less } = useMoney();
  const { tax } = invoice;
  const withTax = invoice.kind === 'tax-document' && tax !== null;
  const discounted = invoice.lines.some((line) => isPositive(line.discount));
  return (
    <Paper
      id={`invoice-${invoice.invoiceId}`}
      title={t(withTax ? 'tax-title' : 'plain-title')}
      number={[t('number'), invoice.documentNumber]}
      issuedOn={invoice.issuedOn}
      invoice={invoice}
    >
      <div className="inv-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('item')}</th>
              <th scope="col" className="inv-wide">
                {t('quantity')}
              </th>
              <th scope="col" className="inv-wide">
                {t('unit-price')}
              </th>
              {discounted ? (
                <th scope="col" className="inv-wide">
                  {t('discount')}
                </th>
              ) : null}
              {withTax ? (
                <th scope="col" className="inv-wide">
                  {t('gst')}
                </th>
              ) : null}
              <th scope="col">{t('amount')}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.position}>
                <td>
                  {line.productName}
                  {line.variantLabel === null ? null : (
                    <span className="inv-sub">{line.variantLabel}</span>
                  )}
                  <span className="inv-sub inv-narrow">{`${t('quantity')}: ${line.quantity}`}</span>
                  <span className="inv-sub inv-narrow">
                    {`${t('unit-price')}: ${money(line.unitPrice)}`}
                  </span>
                  {isPositive(line.discount) ? (
                    <span className="inv-sub inv-narrow">
                      {`${t('discount')}: ${less(line.discount)}`}
                    </span>
                  ) : null}
                  {withTax && line.tax !== null ? (
                    <span className="inv-sub inv-narrow">{`${t('gst')}: ${money(line.tax)}`}</span>
                  ) : null}
                </td>
                <td className="inv-wide">{line.quantity}</td>
                <td className="inv-wide">{money(line.unitPrice)}</td>
                {discounted ? (
                  <td className="inv-wide">
                    {isPositive(line.discount) ? less(line.discount) : '-'}
                  </td>
                ) : null}
                {withTax ? (
                  <td className="inv-wide">{line.tax === null ? '-' : money(line.tax)}</td>
                ) : null}
                <td>{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="inv-sums">
        <dt className="tot">{t(withTax ? 'total-with-gst' : 'total')}</dt>
        <dd className="tot">{money(invoice.total)}</dd>
        {withTax ? (
          <>
            <dt>{t('gst-included')}</dt>
            <dd>{money(tax)}</dd>
          </>
        ) : null}
        {isPositive(invoice.platformPaid) ? (
          <>
            <dt>{t('platform-paid')}</dt>
            <dd>{less(invoice.platformPaid)}</dd>
            <dt className="tot">{t('buyer-paid')}</dt>
            <dd className="tot">{money(invoice.buyerPaid)}</dd>
          </>
        ) : null}
      </dl>
      <div className="inv-notes ac-sub">
        {invoice.kind === 'plain-document' ? <p>{t('not-registered')}</p> : null}
        {isPositive(invoice.delivery) ? (
          <p>{t('delivery', { amount: money(invoice.delivery) })}</p>
        ) : null}
        <p>{t('issued-by')}</p>
      </div>
    </Paper>
  );
}

/** The document of one refund of the invoice. */
function NotePaper({ invoice, note }: { readonly invoice: Invoice; readonly note: InvoiceNote }) {
  const t = useTranslations('account.invoice');
  const { money, less } = useMoney();
  const { tax } = note;
  const withTax = invoice.kind === 'tax-document' && tax !== null;
  return (
    <Paper
      id={`note-${note.noteId}`}
      title={t(withTax ? 'note.tax-title' : 'note.plain-title')}
      number={[t('note.number'), note.documentNumber]}
      issuedOn={note.issuedOn}
      about={invoice}
      invoice={invoice}
    >
      <p>{t('note.explanation', { invoice: invoice.documentNumber, amount: money(note.total) })}</p>
      <div className="inv-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{t('item')}</th>
              <th scope="col" className="inv-wide">
                {t('quantity')}
              </th>
              {withTax ? (
                <th scope="col" className="inv-wide">
                  {t('gst')}
                </th>
              ) : null}
              <th scope="col">{t('amount')}</th>
            </tr>
          </thead>
          <tbody>
            {note.lines.map((line) => (
              <tr key={line.position}>
                <td>
                  {line.productName}
                  {line.variantLabel === null ? null : (
                    <span className="inv-sub">{line.variantLabel}</span>
                  )}
                  <span className="inv-sub inv-narrow">{`${t('quantity')}: ${line.quantity}`}</span>
                  {withTax && line.tax !== null ? (
                    <span className="inv-sub inv-narrow">{`${t('gst')}: ${money(line.tax)}`}</span>
                  ) : null}
                </td>
                <td className="inv-wide">{line.quantity}</td>
                {withTax ? (
                  <td className="inv-wide">{line.tax === null ? '-' : money(line.tax)}</td>
                ) : null}
                <td>{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="inv-sums">
        <dt className="tot">{t(withTax ? 'total-with-gst' : 'total')}</dt>
        <dd className="tot">{money(note.total)}</dd>
        {withTax ? (
          <>
            <dt>{t('gst-included')}</dt>
            <dd>{money(tax)}</dd>
          </>
        ) : null}
        {isPositive(note.platformPaid) ? (
          <>
            <dt>{t('note.platform-paid')}</dt>
            <dd>{less(note.platformPaid)}</dd>
            <dt className="tot">{t('note.buyer-refunded')}</dt>
            <dd className="tot">{money(note.buyerRefunded)}</dd>
          </>
        ) : null}
      </dl>
      <div className="inv-notes ac-sub">
        {invoice.kind === 'plain-document' ? <p>{t('not-registered')}</p> : null}
        {isPositive(note.delivery) ? (
          <p>{t('note.delivery', { amount: money(note.delivery) })}</p>
        ) : null}
        <p>{t('issued-by')}</p>
      </div>
    </Paper>
  );
}
