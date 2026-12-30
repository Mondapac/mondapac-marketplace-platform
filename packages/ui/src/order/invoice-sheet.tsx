import { useId, type ReactNode } from 'react';
import { ltr } from '../format/direction.ts';
import { formatDate, formatMoney } from '../format/format.ts';

interface InvoiceMoney {
  /** Minor units as a decimal string. */
  readonly amount: string;
  readonly currency: string;
}

/**
 * The document of one refund of an invoice (tax 3.2): an adjustment note to a tax invoice, a refund note
 * to a plain one.
 */
export interface InvoiceNote {
  readonly noteId: string;
  /** In the seller's series of notes (`ADJ-000003`). */
  readonly documentNumber: string;
  readonly issuedOn: string;
  readonly lines: readonly {
    /** The place of the line on the invoice. */
    readonly position: number;
    /** Seller text. */
    readonly productName: string;
    readonly variantLabel: string | null;
    readonly quantity: number;
    readonly tax: InvoiceMoney | null;
    readonly total: InvoiceMoney;
  }[];
  readonly total: InvoiceMoney;
  /** Null beside a plain invoice. */
  readonly tax: InvoiceMoney | null;
  /** The part of `total` the platform had paid for the buyer. */
  readonly platformPaid: InvoiceMoney;
  readonly buyerRefunded: InvoiceMoney;
  /** The delivery that the same refund gave back, which is not on this note. */
  readonly delivery: InvoiceMoney;
}

/** An invoice as the API answers it (apps/api ordering/presentation/invoices.dto.ts InvoiceBody). */
export interface Invoice {
  readonly invoiceId: string;
  /** `tax-document` or `plain-document`: only the first may be called a tax invoice. */
  readonly kind: string;
  /** In the seller's own series (`INV-000012`). */
  readonly documentNumber: string;
  readonly sellerOrderId: string;
  /** The seller order's reference (`MP-7K3D-9QXA-1`). */
  readonly reference: string;
  /** The day on the invoice (`2026-12-28`). */
  readonly issuedOn: string;
  /** Null once the legal retention ended. */
  readonly seller: {
    /** Null for an admin who may not see business details; the tax number is null then too. */
    readonly legalName: string | null;
    readonly storeName: string;
    readonly taxNumber: { readonly scheme: string; readonly number: string } | null;
  } | null;
  readonly buyer: { readonly state: string; readonly name: string | null };
  readonly lines: readonly {
    readonly position: number;
    /** Seller text. */
    readonly productName: string;
    readonly variantLabel: string | null;
    readonly quantity: number;
    readonly unitPrice: InvoiceMoney;
    readonly discount: InvoiceMoney;
    readonly tax: InvoiceMoney | null;
    /** The line less its discount, tax included. */
    readonly total: InvoiceMoney;
  }[];
  readonly total: InvoiceMoney;
  /** Null on a plain invoice. */
  readonly tax: InvoiceMoney | null;
  /** The part of `total` the platform paid for the buyer. */
  readonly platformPaid: InvoiceMoney;
  readonly buyerPaid: InvoiceMoney;
  /** What the buyer paid for the delivery, which is not on this invoice. */
  readonly delivery: InvoiceMoney;
  /** The documents of its refunds, in the order of their numbers. */
  readonly notes: readonly InvoiceNote[];
}

/** The words of the sheet, from the panel's own message file. */
export interface InvoiceSheetLabels {
  readonly taxInvoice: string;
  readonly plainInvoice: string;
  readonly number: string;
  readonly issued: string;
  readonly order: string;
  readonly seller: string;
  readonly buyer: string;
  readonly buyerWithheld: string;
  /** Only the admin panel withholds the seller's legal name and number. */
  readonly sellerWithheld?: string;
  readonly namesRemoved: string;
  /** The name of the tax number of a scheme (`abn`). */
  readonly taxNumber: (scheme: string) => string;
  readonly item: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly tax: string;
  readonly amount: string;
  readonly total: string;
  readonly totalWithTax: string;
  readonly taxIncluded: string;
  readonly platformPaid: string;
  readonly buyerPaid: string;
  readonly notRegistered: string;
  readonly issuedBy: string;
  readonly delivery: (amount: string) => string;
  readonly note: {
    readonly taxTitle: string;
    readonly plainTitle: string;
    readonly number: string;
    readonly invoice: string;
    /** What the note does, with the number of its invoice and the sum of the note. */
    readonly explanation: (invoice: string, amount: string) => string;
    readonly platformPaid: string;
    readonly buyerRefunded: string;
    readonly delivery: (amount: string) => string;
  };
}

const isPositive = (money: InvoiceMoney): boolean => BigInt(money.amount) > 0n;

const END = 'text-end tabular-nums rtl:text-start';
const CELL = `${END} py-1 ps-3`;
// A phone has no room for the middle columns: there their values stand under the item's name.
const WIDE_CELL = `${CELL} max-sm:hidden`;

/**
 * One invoice of one seller, laid out to print (tax 3.1). The seller sells the goods; the delivery is
 * the platform's own supply, so it stands in a note and never in the sums. No controls of its own.
 */
export function InvoiceSheet({
  invoice,
  labels,
  locale,
  heading = 'h1',
}: {
  readonly invoice: Invoice;
  readonly labels: InvoiceSheetLabels;
  readonly locale: string;
  /** The level of the title: one invoice is the page (h1), several are sections of it (h2). */
  readonly heading?: 'h1' | 'h2';
}) {
  const money = (value: InvoiceMoney) => formatMoney(value, locale);
  const { tax } = invoice;
  const withTax = invoice.kind === 'tax-document' && tax !== null;
  const discounted = invoice.lines.some((line) => isPositive(line.discount));
  return (
    <Sheet
      title={withTax ? labels.taxInvoice : labels.plainInvoice}
      number={[labels.number, invoice.documentNumber]}
      issuedOn={invoice.issuedOn}
      invoice={invoice}
      labels={labels}
      locale={locale}
      heading={heading}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-fg-muted">
              <th scope="col" className="py-1 text-start font-medium">
                {labels.item}
              </th>
              <th scope="col" className={`${WIDE_CELL} font-medium`}>
                {labels.quantity}
              </th>
              <th scope="col" className={`${WIDE_CELL} font-medium`}>
                {labels.unitPrice}
              </th>
              {discounted ? (
                <th scope="col" className={`${WIDE_CELL} font-medium`}>
                  {labels.discount}
                </th>
              ) : null}
              {withTax ? (
                <th scope="col" className={`${WIDE_CELL} font-medium`}>
                  {labels.tax}
                </th>
              ) : null}
              <th scope="col" className={`${CELL} font-medium`}>
                {labels.amount}
              </th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.position} className="border-t border-line-row align-top">
                <td className="min-w-40 py-1 break-words">
                  {line.productName}
                  {line.variantLabel === null ? null : (
                    <span className="block text-fg-muted">{line.variantLabel}</span>
                  )}
                  <span className="flex flex-col text-fg-muted sm:hidden">
                    <span>{`${labels.quantity}: ${line.quantity}`}</span>
                    <span>{`${labels.unitPrice}: ${money(line.unitPrice)}`}</span>
                    {isPositive(line.discount) ? (
                      <span>{`${labels.discount}: ${ltr(`−${money(line.discount)}`, locale)}`}</span>
                    ) : null}
                    {withTax && line.tax !== null ? (
                      <span>{`${labels.tax}: ${money(line.tax)}`}</span>
                    ) : null}
                  </span>
                </td>
                <td className={WIDE_CELL}>{line.quantity}</td>
                <td className={WIDE_CELL}>{money(line.unitPrice)}</td>
                {discounted ? (
                  <td className={WIDE_CELL}>
                    {isPositive(line.discount) ? ltr(`−${money(line.discount)}`, locale) : '-'}
                  </td>
                ) : null}
                {withTax ? (
                  <td className={WIDE_CELL}>{line.tax === null ? '-' : money(line.tax)}</td>
                ) : null}
                <td className={CELL}>{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-2 text-sm">
        <dt className="font-semibold">{withTax ? labels.totalWithTax : labels.total}</dt>
        <dd className={`${END} font-semibold`}>{money(invoice.total)}</dd>
        {withTax ? (
          <>
            <dt className="text-fg-muted">{labels.taxIncluded}</dt>
            <dd className={`${END} text-fg-muted`}>{money(tax)}</dd>
          </>
        ) : null}
        {isPositive(invoice.platformPaid) ? (
          <>
            <dt>{labels.platformPaid}</dt>
            <dd className={END}>{ltr(`−${money(invoice.platformPaid)}`, locale)}</dd>
            <dt className="font-semibold">{labels.buyerPaid}</dt>
            <dd className={`${END} font-semibold`}>{money(invoice.buyerPaid)}</dd>
          </>
        ) : null}
      </dl>
      <div className="flex flex-col gap-1 text-sm text-fg-muted">
        {invoice.kind === 'plain-document' ? <p>{labels.notRegistered}</p> : null}
        {isPositive(invoice.delivery) ? <p>{labels.delivery(money(invoice.delivery))}</p> : null}
        <p>{labels.issuedBy}</p>
      </div>
    </Sheet>
  );
}

/** The document of one refund of `invoice`, laid out to print like the invoice itself (tax 3.2). */
export function InvoiceNoteSheet({
  invoice,
  note,
  labels,
  locale,
}: {
  readonly invoice: Invoice;
  readonly note: InvoiceNote;
  readonly labels: InvoiceSheetLabels;
  readonly locale: string;
}) {
  const money = (value: InvoiceMoney) => formatMoney(value, locale);
  const { tax } = note;
  const withTax = invoice.kind === 'tax-document' && tax !== null;
  return (
    <Sheet
      title={withTax ? labels.note.taxTitle : labels.note.plainTitle}
      number={[labels.note.number, note.documentNumber]}
      issuedOn={note.issuedOn}
      about={[
        labels.note.invoice,
        invoice.documentNumber,
        formatDate(`${invoice.issuedOn}T00:00:00Z`, locale, 'UTC'),
      ]}
      invoice={invoice}
      labels={labels}
      locale={locale}
      heading="h2"
    >
      <p className="text-sm">
        {labels.note.explanation(invoice.documentNumber, money(note.total))}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-fg-muted">
              <th scope="col" className="py-1 text-start font-medium">
                {labels.item}
              </th>
              <th scope="col" className={`${WIDE_CELL} font-medium`}>
                {labels.quantity}
              </th>
              {withTax ? (
                <th scope="col" className={`${WIDE_CELL} font-medium`}>
                  {labels.tax}
                </th>
              ) : null}
              <th scope="col" className={`${CELL} font-medium`}>
                {labels.amount}
              </th>
            </tr>
          </thead>
          <tbody>
            {note.lines.map((line) => (
              <tr key={line.position} className="border-t border-line-row align-top">
                <td className="min-w-40 py-1 break-words">
                  {line.productName}
                  {line.variantLabel === null ? null : (
                    <span className="block text-fg-muted">{line.variantLabel}</span>
                  )}
                  <span className="flex flex-col text-fg-muted sm:hidden">
                    <span>{`${labels.quantity}: ${line.quantity}`}</span>
                    {withTax && line.tax !== null ? (
                      <span>{`${labels.tax}: ${money(line.tax)}`}</span>
                    ) : null}
                  </span>
                </td>
                <td className={WIDE_CELL}>{line.quantity}</td>
                {withTax ? (
                  <td className={WIDE_CELL}>{line.tax === null ? '-' : money(line.tax)}</td>
                ) : null}
                <td className={CELL}>{money(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-2 text-sm">
        <dt className="font-semibold">{withTax ? labels.totalWithTax : labels.total}</dt>
        <dd className={`${END} font-semibold`}>{money(note.total)}</dd>
        {withTax ? (
          <>
            <dt className="text-fg-muted">{labels.taxIncluded}</dt>
            <dd className={`${END} text-fg-muted`}>{money(tax)}</dd>
          </>
        ) : null}
        {isPositive(note.platformPaid) ? (
          <>
            <dt>{labels.note.platformPaid}</dt>
            <dd className={END}>{ltr(`−${money(note.platformPaid)}`, locale)}</dd>
            <dt className="font-semibold">{labels.note.buyerRefunded}</dt>
            <dd className={`${END} font-semibold`}>{money(note.buyerRefunded)}</dd>
          </>
        ) : null}
      </dl>
      <div className="flex flex-col gap-1 text-sm text-fg-muted">
        {invoice.kind === 'plain-document' ? <p>{labels.notRegistered}</p> : null}
        {isPositive(note.delivery) ? <p>{labels.note.delivery(money(note.delivery))}</p> : null}
        <p>{labels.issuedBy}</p>
      </div>
    </Sheet>
  );
}

/** What an invoice and a note have in common: the title, the numbers and who sold and bought. */
function Sheet({
  title,
  number,
  issuedOn,
  about,
  invoice: { reference, seller, buyer },
  labels,
  locale,
  heading: Heading,
  children,
}: {
  readonly title: string;
  readonly number: readonly [label: string, value: string];
  readonly issuedOn: string;
  /** The document that this one is about: its label, number and day. */
  readonly about?: readonly [label: string, number: string, day: string];
  readonly invoice: Pick<Invoice, 'reference' | 'seller' | 'buyer'>;
  readonly labels: InvoiceSheetLabels;
  readonly locale: string;
  readonly heading: 'h1' | 'h2';
  readonly children: ReactNode;
}) {
  const id = useId();
  const Party = Heading === 'h1' ? 'h2' : 'h3';
  return (
    <article
      aria-labelledby={`${id} ${id}-number`}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 print:border-0 print:p-0"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <Heading id={id} className="text-xl font-semibold">
          {title}
        </Heading>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 text-sm">
          <dt className="text-fg-muted">{number[0]}</dt>
          <dd className="font-medium tabular-nums">
            <bdi id={`${id}-number`}>{number[1]}</bdi>
          </dd>
          <dt className="text-fg-muted">{labels.issued}</dt>
          <dd>{formatDate(`${issuedOn}T00:00:00Z`, locale, 'UTC')}</dd>
          {about === undefined ? null : (
            <>
              <dt className="text-fg-muted">{about[0]}</dt>
              <dd>
                <bdi>{about[1]}</bdi>
                <span className="block text-fg-muted">{about[2]}</span>
              </dd>
            </>
          )}
          <dt className="text-fg-muted">{labels.order}</dt>
          <dd>
            <bdi>{reference}</bdi>
          </dd>
        </dl>
      </header>
      {seller === null ? (
        <p className="text-sm text-fg-muted">{labels.namesRemoved}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
          <section className="flex flex-col gap-1">
            <Party className="font-semibold">{labels.seller}</Party>
            {seller.legalName === null ? null : <p className="break-words">{seller.legalName}</p>}
            {seller.storeName === seller.legalName ? null : (
              <p className="break-words text-fg-muted">{seller.storeName}</p>
            )}
            {seller.taxNumber === null ? null : (
              <p>
                {labels.taxNumber(seller.taxNumber.scheme)} <bdi>{seller.taxNumber.number}</bdi>
              </p>
            )}
            {seller.legalName === null ? (
              <p className="text-fg-muted">{labels.sellerWithheld}</p>
            ) : null}
          </section>
          {buyer.state === 'named' || buyer.state === 'withheld' ? (
            <section className="flex flex-col gap-1">
              <Party className="font-semibold">{labels.buyer}</Party>
              {buyer.name === null ? (
                <p className="text-fg-muted">{labels.buyerWithheld}</p>
              ) : (
                <p className="break-words">{buyer.name}</p>
              )}
            </section>
          ) : null}
        </div>
      )}
      {children}
    </article>
  );
}
