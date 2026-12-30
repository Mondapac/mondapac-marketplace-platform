import type { ReactNode } from 'react';
import { ltr } from '../format/direction.ts';
import { formatDate, formatMoney, formatPercent } from '../format/format.ts';
import { DocumentFrame } from './document-frame.tsx';

interface Party {
  readonly legalName: string;
  readonly businessNumber: { readonly scheme: string; readonly number: string } | null;
}
interface Parties {
  /** The platform. */
  readonly issuer: Party;
  /** The seller; null when the reader may not see the business details of sellers. */
  readonly recipient: Party | null;
}
/** Minor units as decimal strings, in the currency of the invoice. */
interface Amounts {
  readonly commission: string;
  readonly tax: string;
  readonly total: string;
}

/** Commission that a refund gave back after the invoice: an adjustment note. */
export interface CommissionNote {
  readonly noteId: string;
  /** In the seller's series of notes (`CMA-7KQ4M-000001`). */
  readonly documentNumber: string;
  readonly issuedOn: string;
  /** The refunded order; null when it cannot be read. */
  readonly orderReference: string | null;
  readonly parties: Parties | null;
  readonly returned: Amounts;
}

/**
 * The platform's tax invoice for the commission of one payout, as the API answers it (apps/api
 * commission-payouts/presentation/commission-invoice.dto.ts).
 */
export interface CommissionInvoice {
  readonly payoutId: string;
  /** In the seller's own series (`COM-7KQ4M-000001`). */
  readonly documentNumber: string;
  /** The day on the invoice (`2026-12-28`). */
  readonly issuedOn: string;
  readonly currency: string;
  /** Null once the legal retention ended. */
  readonly parties: Parties | null;
  readonly lines: readonly {
    /** `charge`, or `return`: commission that a refund gave back. */
    readonly kind: string;
    /** `payout`, `outside` (an order that brought no payout) or `earlier` (of an earlier invoice). */
    readonly basis: string;
    /** Basis points; null for orders with several rates. */
    readonly commissionRateBps: number | null;
    readonly taxRateBps: number;
    readonly count: number;
    readonly base: string;
    readonly commission: string;
    readonly tax: string;
  }[];
  readonly total: Amounts;
  /** The newest of them, newest first. */
  readonly notes: readonly CommissionNote[];
  readonly noteCount: number;
}

/** The words of the sheets, from the panel's own message file. `rate` is a formatted percentage. */
export interface CommissionInvoiceLabels {
  readonly title: string;
  readonly number: string;
  readonly issued: string;
  readonly payout: string;
  readonly from: string;
  readonly to: string;
  readonly businessNumber: (scheme: string) => string;
  readonly namesRemoved: string;
  /** In place of the seller; only a panel that can withhold it needs it. */
  readonly recipientWithheld?: string;
  readonly item: string;
  readonly amount: string;
  readonly commission: (rate: string | null) => string;
  readonly commissionReturned: (rate: string | null) => string;
  readonly tax: (rate: string) => string;
  readonly taxReturned: (rate: string) => string;
  /** What a row is about: how many orders or refunds, and their goods. */
  readonly about: (line: {
    readonly kind: string;
    readonly basis: string;
    readonly count: number;
    readonly goods: string;
  }) => string;
  readonly totalWithoutTax: string;
  readonly totalTax: string;
  readonly totalWithTax: string;
  /** That the amount was already taken out of the sales. */
  readonly settled: string;
  readonly note: {
    readonly title: string;
    readonly number: string;
    readonly invoice: string;
    readonly order: string;
    readonly explanation: (amount: string) => string;
    readonly commission: string;
    readonly tax: string;
    readonly total: string;
    readonly settled: string;
  };
}

const END = 'text-end tabular-nums rtl:text-start';

/**
 * The platform's tax invoice to a seller for the commission of one payout, laid out to print (tax 3.5):
 * the commission and the tax on it are two rows of their own. No controls.
 */
export function CommissionInvoiceSheet({
  invoice,
  payoutLabel,
  labels,
  locale,
  heading = 'h1',
}: {
  readonly invoice: CommissionInvoice;
  /** The payout as the panel names it. */
  readonly payoutLabel: string;
  readonly labels: CommissionInvoiceLabels;
  readonly locale: string;
  readonly heading?: 'h1' | 'h2';
}) {
  const { currency, total } = invoice;
  const money = (amount: string) => formatMoney({ amount, currency }, locale);
  const rate = (bps: number) => formatPercent(bps / 10_000, locale);
  return (
    <DocumentFrame
      title={labels.title}
      number={[labels.number, invoice.documentNumber]}
      heading={heading}
      facts={[
        [labels.issued, dayOf(invoice.issuedOn, locale)],
        [labels.payout, <bdi key="payout">{payoutLabel}</bdi>],
      ]}
    >
      <PartiesOf parties={invoice.parties} labels={labels} heading={heading} />
      <table className="w-full text-sm">
        <thead>
          <tr className="text-fg-muted">
            <th scope="col" className="py-1 text-start font-medium">
              {labels.item}
            </th>
            <th scope="col" className={`${END} py-1 ps-3 font-medium`}>
              {labels.amount}
            </th>
          </tr>
        </thead>
        {invoice.lines.map((line, index) => {
          const back = line.kind === 'return';
          const amount = (value: string) =>
            back && value !== '0' ? ltr(`−${money(value)}`, locale) : money(value);
          const taken = line.commissionRateBps === null ? null : rate(line.commissionRateBps);
          return (
            <tbody
              key={index}
              className="border-t border-line-row align-top print:break-inside-avoid"
            >
              <tr>
                <th scope="row" className="pt-1 text-start font-normal break-words">
                  {back ? labels.commissionReturned(taken) : labels.commission(taken)}
                  <span className="block text-fg-muted">
                    {labels.about({ ...line, goods: money(line.base) })}
                  </span>
                </th>
                <td className={`${END} pt-1 ps-3`}>{amount(line.commission)}</td>
              </tr>
              <tr>
                <th scope="row" className="py-1 text-start font-normal break-words">
                  {(back ? labels.taxReturned : labels.tax)(rate(line.taxRateBps))}
                </th>
                <td className={`${END} py-1 ps-3`}>{amount(line.tax)}</td>
              </tr>
            </tbody>
          );
        })}
      </table>
      <Totals
        rows={[
          [labels.totalWithoutTax, money(total.commission)],
          [labels.totalTax, money(total.tax)],
        ]}
        total={[labels.totalWithTax, money(total.total)]}
      />
      <p className="text-sm text-fg-muted">{labels.settled}</p>
    </DocumentFrame>
  );
}

/** One adjustment note of a commission invoice, laid out to print like the invoice itself. */
export function CommissionNoteSheet({
  invoice,
  note,
  labels,
  locale,
}: {
  readonly invoice: CommissionInvoice;
  readonly note: CommissionNote;
  readonly labels: CommissionInvoiceLabels;
  readonly locale: string;
}) {
  const { currency } = invoice;
  const money = (amount: string) => formatMoney({ amount, currency }, locale);
  const { returned } = note;
  return (
    <DocumentFrame
      title={labels.note.title}
      number={[labels.note.number, note.documentNumber]}
      heading="h2"
      facts={[
        [labels.issued, dayOf(note.issuedOn, locale)],
        [
          labels.note.invoice,
          <>
            <bdi className="whitespace-nowrap">{invoice.documentNumber}</bdi>
            <span className="block text-fg-muted">{dayOf(invoice.issuedOn, locale)}</span>
          </>,
        ],
        ...(note.orderReference === null
          ? []
          : [[labels.note.order, <bdi key="order">{note.orderReference}</bdi>] as const]),
      ]}
    >
      <PartiesOf parties={note.parties} labels={labels} heading="h2" />
      <p className="text-sm">{labels.note.explanation(money(returned.total))}</p>
      <Totals
        rows={[
          [labels.note.commission, money(returned.commission)],
          [labels.note.tax, money(returned.tax)],
        ]}
        total={[labels.note.total, money(returned.total)]}
      />
      <p className="text-sm text-fg-muted">{labels.note.settled}</p>
    </DocumentFrame>
  );
}

const dayOf = (day: string, locale: string): string =>
  formatDate(`${day}T00:00:00Z`, locale, 'UTC');

function Totals({
  rows,
  total,
}: {
  readonly rows: readonly (readonly [label: string, amount: string])[];
  readonly total: readonly [label: string, amount: string];
}) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 border-t border-line pt-2 text-sm print:break-inside-avoid">
      {rows.map(([label, amount]) => (
        <Row key={label} label={label} amount={amount} />
      ))}
      <Row label={total[0]} amount={total[1]} strong />
    </dl>
  );
}

const Row = ({
  label,
  amount,
  strong = false,
}: {
  readonly label: string;
  readonly amount: string;
  readonly strong?: boolean;
}): ReactNode => (
  <>
    <dt className={strong ? 'font-semibold' : ''}>{label}</dt>
    <dd className={`${END} ${strong ? 'font-semibold' : ''}`}>{amount}</dd>
  </>
);

function PartiesOf({
  parties,
  labels,
  heading,
}: {
  readonly parties: Parties | null;
  readonly labels: CommissionInvoiceLabels;
  readonly heading: 'h1' | 'h2';
}) {
  if (parties === null) return <p className="text-sm text-fg-muted">{labels.namesRemoved}</p>;
  const Title = heading === 'h1' ? 'h2' : 'h3';
  return (
    <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
      {(
        [
          [labels.from, parties.issuer],
          [labels.to, parties.recipient],
        ] as const
      ).map(([title, party]) => (
        <section key={title} className="flex flex-col gap-1">
          <Title className="font-semibold">{title}</Title>
          {party === null ? (
            <p className="text-fg-muted">{labels.recipientWithheld}</p>
          ) : (
            <p className="break-words">
              <bdi>{party.legalName}</bdi>
            </p>
          )}
          {party === null || party.businessNumber === null ? null : (
            <p>
              {labels.businessNumber(party.businessNumber.scheme)}{' '}
              <bdi>{party.businessNumber.number}</bdi>
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
