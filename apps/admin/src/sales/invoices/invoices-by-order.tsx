'use client';

import { Badge, type RowSelectionState } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { CustomerCell } from '../customer-cell.tsx';
import { MoneyCell, OrderLink, StoreCell, TimeCell } from '../cells.tsx';
import type { DocumentRow } from './invoices-types.ts';

/** The order reference without its seller part: `MP-7K3D-9QXA-2` is part 2 of `MP-7K3D-9QXA`. */
export const orderReferenceOf = (reference: string): string => reference.replace(/-\d+$/, '');

export interface OrderGroup {
  readonly orderId: string;
  readonly reference: string;
  readonly documents: readonly DocumentRow[];
}

/**
 * The documents of one page grouped by order, in the order the page lists them, each order with
 * its order confirmations first (by seller part) and then its credit notes (oldest first). `also`
 * are the other kind of document of the same orders, read for them, so an order shows all of its
 * documents whichever tab is open.
 */
export function groupByOrder(
  rows: readonly DocumentRow[],
  also: readonly DocumentRow[],
): readonly OrderGroup[] {
  const order: string[] = [];
  const byOrder = new Map<string, DocumentRow[]>();
  for (const row of [...rows, ...also]) {
    const list = byOrder.get(row.orderId);
    if (list === undefined) {
      byOrder.set(row.orderId, [row]);
      if (rows.includes(row)) order.push(row.orderId);
    } else if (!list.some((known) => known.documentId === row.documentId)) list.push(row);
  }
  return order.map((orderId) => {
    const documents = (byOrder.get(orderId) ?? []).slice().sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'order-confirmation' ? -1 : 1;
      return a.kind === 'order-confirmation'
        ? a.reference.localeCompare(b.reference)
        : a.issuedAt.localeCompare(b.issuedAt);
    });
    return { orderId, reference: orderReferenceOf(documents[0]!.reference), documents };
  });
}

const LINK =
  'inline-flex min-h-12 items-center whitespace-nowrap text-sm font-medium text-link hover:underline md:min-h-0';

/**
 * The Invoices list by order: one block per order (its reference, customer and the number of
 * documents), and under it one line per document: its kind and store, issue time, amount and the
 * direct actions. An order confirmation has View and Download PDF (the printable page, the second
 * with the print dialog); a credit note has no printable copy yet, so it opens its order. The
 * boxes select the rows of the open tab only, as in the table.
 */
export function InvoicesByOrder({
  groups,
  tab,
  zone,
  selection,
  empty,
  actionsOn = true,
  dimmed = false,
}: {
  readonly groups: readonly OrderGroup[];
  readonly tab: 'order-confirmation' | 'credit-note';
  readonly zone: string;
  readonly selection: RowSelectionState;
  readonly empty: ReactNode;
  /** False for rows kept after a failed refresh: they belong to another list. */
  readonly actionsOn?: boolean;
  readonly dimmed?: boolean;
}) {
  const t = useTranslations('invoices');
  if (groups.length === 0) return <>{empty}</>;
  return (
    <ul
      className={`flex flex-col gap-3 ${dimmed ? 'opacity-60' : ''}`}
      aria-label={t('by-order.label')}
    >
      {groups.map((group) => {
        const first = group.documents[0]!;
        return (
          <li key={group.orderId} className="rounded-lg border border-line bg-surface">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3">
              <OrderLink orderId={group.orderId} reference={group.reference} />
              <CustomerCell customer={first.customer} accountId={first.accountId} />
              <span className="text-sm text-fg-muted">
                {t('by-order.documents', { count: group.documents.length })}
              </span>
            </div>
            <ul>
              {group.documents.map((row) => {
                const credit = row.kind === 'credit-note';
                const selectable = row.kind === tab;
                const order = `/orders/${encodeURIComponent(row.orderId)}`;
                return (
                  <li
                    key={row.documentId}
                    className="grid grid-cols-[1rem_1fr] items-center gap-x-3 gap-y-1 border-t border-line px-4 py-3 first:border-t-0 md:grid-cols-[1rem_11rem_minmax(0,1fr)_5.5rem_9.5rem_6rem_11rem] md:gap-x-4 md:py-2"
                  >
                    {selectable ? (
                      <input
                        type="checkbox"
                        className="size-4 accent-[var(--color-link)]"
                        checked={selection.allMatching || selection.selected.has(row.documentId)}
                        onChange={() => selection.toggleRow(row.documentId)}
                        aria-label={t('select.row', { name: t('row-name', { id: row.reference }) })}
                      />
                    ) : (
                      <span className="size-4" aria-hidden="true" />
                    )}
                    <span className="col-start-2 font-medium md:col-auto">
                      {credit ? t('by-order.credit-note') : t('by-order.confirmation')}
                    </span>
                    <span className="col-start-2 min-w-0 text-sm text-fg-muted md:col-auto">
                      <StoreCell storeName={row.storeName} sellerId={row.sellerId} />
                    </span>
                    <span className="col-start-2 md:col-auto">
                      <Badge tone="success">{t('by-order.issued')}</Badge>
                    </span>
                    <span className="col-start-2 text-sm md:col-auto">
                      <TimeCell at={row.issuedAt} zone={zone} />
                    </span>
                    <span className="col-start-2 md:col-auto md:text-end md:rtl:text-start">
                      <MoneyCell money={row.total} strong />
                    </span>
                    {actionsOn ? (
                      <span className="col-start-2 flex flex-wrap gap-x-4 gap-y-1 md:col-auto">
                        {credit ? (
                          <a className={LINK} href={order}>
                            {t('by-order.view-order')}
                          </a>
                        ) : (
                          <>
                            <a className={LINK} href={`${order}/document`}>
                              {t('by-order.view')}
                            </a>
                            <a className={LINK} href={`${order}/document?print=1`}>
                              {t('by-order.download')}
                            </a>
                          </>
                        )}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
