'use client';

import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useCountries } from '../shared/code-words.ts';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { DocumentActions } from '../orders/document-actions.tsx';
import { DELIVERY_METHODS } from '../orders/types.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { EMAIL_KINDS, EVIDENCE_GAPS, type EvidencePack } from './case-types.ts';
import type { DisputeMoney } from './types.ts';
import { useReasonText } from './use-reason-text.ts';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly pack: EvidencePack }
  | {
      readonly kind: 'failed';
      readonly text: 'denied' | 'not-found' | 'throttled' | 'unavailable';
    };

const isPositive = (money: DisputeMoney): boolean => BigInt(money.amountMinor) > 0n;

/**
 * The evidence pack of one dispute, laid out to print: the receipt, the buyer, the deliveries, the
 * emails the buyer was sent and the sellers' answers, for this order only. Making it is recorded
 * (who, when, which case), so the page asks for it once, when it opens. Nothing is sent anywhere:
 * an admin saves the page as a PDF and submits it in the Stripe Dashboard.
 */
export function EvidencePackView({
  disputeId,
  zone,
  csrfToken,
}: {
  readonly disputeId: string;
  readonly zone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('disputes.pack');
  const [state, setState] = useState<State>({ kind: 'loading' });
  const asked = useRef(false);
  const back = `/disputes/${encodeURIComponent(disputeId)}`;

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const result = await callApi<EvidencePack>(
      'POST',
      `commission-payouts/admin/disputes/${encodeURIComponent(disputeId)}/evidence-pack`,
      {},
      csrfToken,
    );
    if (result.ok) {
      setState({ kind: 'ready', pack: result.body });
      return;
    }
    const { status, code } = result.failure;
    if (status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setState({
      kind: 'failed',
      text:
        status === 403
          ? 'denied'
          : status === 404
            ? 'not-found'
            : code === 'request.throttled'
              ? 'throttled'
              : 'unavailable',
    });
  }, [disputeId, csrfToken]);

  useEffect(() => {
    // Once: every opening of the pack is recorded and counted.
    if (asked.current) return;
    asked.current = true;
    void load();
  }, [load]);

  if (state.kind === 'ready') return <Pack pack={state.pack} zone={zone} back={back} />;
  return (
    <div className="flex flex-col gap-4">
      <BackLink href={back} label={t('back')} />
      <PageHeader title={t('title')} />
      {state.kind === 'loading' ? (
        <p role="status" className="text-fg-muted">
          {t('loading')}
        </p>
      ) : state.text === 'unavailable' ? (
        <LoadError
          message={t('error.unavailable')}
          retryLabel={t('retry')}
          onRetry={() => void load()}
        />
      ) : (
        <p role="alert">{t(`error.${state.text}`)}</p>
      )}
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex break-inside-avoid flex-col gap-2 rounded-lg border border-line bg-surface p-4">
      <h2 className="break-after-avoid font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** One fact per line; an empty fact is left out. */
function Facts({
  rows,
}: {
  readonly rows: readonly (readonly [label: string, value: ReactNode | null])[];
}) {
  return (
    <dl className="grid grid-cols-1 gap-x-3 gap-y-1 text-sm sm:grid-cols-[10rem_1fr] print:grid-cols-[10rem_1fr]">
      {rows.map(([label, value]) =>
        value === null ? null : (
          <div key={label} className="contents">
            <dt className="text-fg-muted">{label}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

function Pack({
  pack,
  zone,
  back,
}: {
  readonly pack: EvidencePack;
  readonly zone: string;
  readonly back: string;
}) {
  const t = useTranslations('disputes.pack');
  const td = useTranslations('disputes');
  const to = useTranslations('orders');
  const countries = useCountries();
  const reasonText = useReasonText();
  const locale = useLocale();
  const { dispute, receipt, buyer, deliveries, emails, sellerAnswers } = pack;
  // The bank reads these times, so each names its zone.
  const at = (iso: string) => formatInstantInZone(iso, locale, zone);
  const maybe = (iso: string | null) => (iso === null ? null : at(iso));
  const money = (value: DisputeMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const minus = (value: DisputeMoney) => ltr(`−${money(value)}`, locale);
  const storeOf = (part: { storeName: string | null; reference: string }) =>
    part.storeName?.trim() || part.reference;
  const method = (value: string) => {
    const known = DELIVERY_METHODS.find((entry) => entry === value);
    return known === undefined ? value : to(`delivery-method.${known}`);
  };
  const fleet = (value: string) =>
    to.has(`delivery.fleet.${value}`)
      ? to(`delivery.fleet.${value}` as 'delivery.fleet.uber_direct')
      : value;
  const emailKind = (value: string) => {
    const known = EMAIL_KINDS.find((entry) => entry === value);
    return t(`email.${known ?? 'other'}`);
  };
  const gaps = EVIDENCE_GAPS.filter((gap) => gap !== 'buyer-hidden' && pack.gaps.includes(gap));
  const address = buyer?.address ?? null;
  const headCell = 'py-1 font-medium';
  const numberCell = 'py-1 ps-3 text-end rtl:text-start tabular-nums';

  return (
    <article className="print-only-document mx-auto flex w-full max-w-4xl flex-col gap-4">
      <DocumentActions
        backHref={back}
        backLabel={t('back')}
        printLabel={t('print')}
        pdfLabel={t('pdf')}
        fileName={t('file-name', { reference: receipt.reference })}
      />
      <div className="flex flex-col gap-1 text-sm text-fg-muted print:hidden">
        <p>{td('evidence-list.intro')}</p>
        {gaps.length === 0 ? null : (
          <p>
            {t('gaps', {
              parts: listText(
                gaps.map((gap) => t(`gap.${gap}`)),
                locale,
              ),
            })}
          </p>
        )}
        {pack.gaps.includes('buyer-hidden') ? <p>{t('buyer-hidden')}</p> : null}
      </div>
      <header className="flex flex-col gap-1">
        <PageHeader title={t('title')} />
        <p className="text-sm text-fg-muted wrap-anywhere">
          {t('line', {
            reference: receipt.reference,
            dispute: dispute.providerDisputeId,
            at: at(pack.preparedAt),
          })}
        </p>
      </header>
      <Section title={t('section.dispute')}>
        <Facts
          rows={[
            [t('field.reason'), reasonText(dispute.reason)],
            [t('field.disputed'), money(dispute.amount)],
            [t('field.opened'), at(dispute.openedAt)],
          ]}
        />
      </Section>
      <Section title={t('section.receipt')}>
        <Facts
          rows={[
            [t('field.order'), receipt.reference],
            [t('field.placed'), at(receipt.placedAt)],
            [t('field.paid'), maybe(receipt.paidAt)],
          ]}
        />
        {receipt.stores.map((store) => (
          <div
            key={store.reference}
            className="flex break-inside-avoid flex-col gap-2 border-t border-line pt-3"
          >
            <h3 className="break-after-avoid font-medium wrap-anywhere">
              <bdi>{storeOf(store)}</bdi>
              {store.storeName === null ? null : (
                <span className="font-normal whitespace-nowrap text-fg-muted">
                  {' '}
                  · {store.reference}
                </span>
              )}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm" aria-label={storeOf(store)}>
                <thead>
                  <tr className="text-fg-muted">
                    <th scope="col" className={`${headCell} text-start`}>
                      {t('table.item')}
                    </th>
                    <th scope="col" className={`${headCell} ps-3 text-end rtl:text-start`}>
                      {t('table.quantity')}
                    </th>
                    <th scope="col" className={`${headCell} ps-3 text-end rtl:text-start`}>
                      {t('table.price')}
                    </th>
                    <th scope="col" className={`${headCell} ps-3 text-end rtl:text-start`}>
                      {t('table.amount')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {store.lines.map((line, index) => (
                    <tr key={index} className="break-inside-avoid border-t border-line-row">
                      <td className="py-1 pe-2 wrap-anywhere">
                        {line.productName ?? t('table.item')}
                        {line.variantLabel === null ? null : (
                          <span className="block text-fg-muted">{line.variantLabel}</span>
                        )}
                      </td>
                      <td className={numberCell}>{line.quantity}</td>
                      <td className={numberCell}>{money(line.unitPrice)}</td>
                      <td className={numberCell}>
                        {money(line.amount)}
                        {isPositive(line.discount) ? (
                          <span className="block text-fg-muted">
                            {t('table.discount', { amount: minus(line.discount) })}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Facts
              rows={[
                [t('field.shipping'), money(store.shipping)],
                [
                  t('field.shipping-discount'),
                  isPositive(store.shippingDiscount) ? minus(store.shippingDiscount) : null,
                ],
                [t('field.store-total'), money(store.total)],
              ]}
            />
          </div>
        ))}
        <div className="border-t border-line pt-3">
          <Facts
            rows={[
              [t('field.total'), <strong key="total">{money(receipt.total)}</strong>],
              [t('field.tax'), receipt.tax === null ? null : money(receipt.tax)],
              [
                t('field.store-credit'),
                isPositive(receipt.storeCredit) ? money(receipt.storeCredit) : null,
              ],
              [t('field.card'), money(receipt.cardAmount)],
              ...receipt.refunds.map(
                (refund, index) =>
                  [
                    t('field.refund', { number: index + 1 }),
                    refund.settledAt === null
                      ? t('refund-pending', { amount: money(refund.amount) })
                      : t('refund', { amount: money(refund.amount), at: at(refund.settledAt) }),
                  ] as const,
              ),
            ]}
          />
        </div>
      </Section>
      {buyer === null ? null : (
        <Section title={t('section.buyer')}>
          <Facts
            rows={[
              [t('field.name'), buyer.displayName],
              [t('field.email'), buyer.email === null ? null : <bdi>{buyer.email}</bdi>],
              [
                t('field.address'),
                address === null ? null : (
                  <address className="not-italic">
                    {[
                      address.recipient,
                      address.line1,
                      address.line2,
                      [address.suburb, address.region, address.postcode].filter(Boolean).join(' '),
                      countries.nameOf(address.countryCode),
                    ]
                      .filter(Boolean)
                      .map((line, index) => (
                        <span key={index} className="block">
                          {line}
                        </span>
                      ))}
                  </address>
                ),
              ],
            ]}
          />
        </Section>
      )}
      {deliveries.length === 0 ? null : (
        <Section title={t('section.delivery')}>
          {deliveries.map((delivery) => {
            const pickup = delivery.deliveryMethod === 'pickup';
            const { courier } = delivery;
            return (
              <div
                key={delivery.reference}
                className="flex break-inside-avoid flex-col gap-2 border-t border-line pt-3 first-of-type:border-t-0 first-of-type:pt-0"
              >
                <h3 className="font-medium wrap-anywhere">
                  <bdi>{storeOf(delivery)}</bdi>
                </h3>
                <Facts
                  rows={[
                    [t('field.method'), method(delivery.deliveryMethod)],
                    [t('field.carrier'), delivery.carrier],
                    [t('field.tracking'), delivery.trackingRef],
                    [t('field.shipped'), pickup ? null : maybe(delivery.shippedAt)],
                    [
                      t(pickup ? 'field.collected' : 'field.delivered'),
                      maybe(delivery.deliveredAt),
                    ],
                    [
                      t('field.courier'),
                      courier === null
                        ? null
                        : t('courier', {
                            fleet: fleet(courier.fleet),
                            reference: courier.reference,
                          }),
                    ],
                    [t('field.booked'), courier === null ? null : at(courier.bookedAt)],
                    [t('field.updated'), courier === null ? null : at(courier.updatedAt)],
                    [
                      t('field.proof'),
                      courier === null || !courier.proofOfDelivery ? null : t('proof-held'),
                    ],
                  ]}
                />
              </div>
            );
          })}
        </Section>
      )}
      {emails.length === 0 ? null : (
        <Section title={t('section.emails')}>
          <p className="text-sm text-fg-muted">{t('emails-help')}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label={t('section.emails')}>
              <thead>
                <tr className="text-fg-muted">
                  <th scope="col" className={`${headCell} text-start`}>
                    {t('table.email')}
                  </th>
                  <th scope="col" className={`${headCell} text-start`}>
                    {t('table.about')}
                  </th>
                  <th scope="col" className={`${headCell} text-start`}>
                    {t('table.handed')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {emails.map((email, index) => (
                  <tr key={index} className="break-inside-avoid border-t border-line-row">
                    <td className="py-1 pe-2">{emailKind(email.kind)}</td>
                    <td className="py-1 pe-2 whitespace-nowrap">
                      {email.reference ?? receipt.reference}
                    </td>
                    <td className="py-1">{at(email.sentAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {sellerAnswers.length === 0 ? null : (
        <Section title={t('section.answers')}>
          {sellerAnswers.map((answer) => (
            <div
              key={answer.reference}
              className="flex break-inside-avoid flex-col gap-1 border-t border-line pt-3 text-sm first-of-type:border-t-0 first-of-type:pt-0"
            >
              <h3 className="break-after-avoid font-medium wrap-anywhere">
                <bdi>{storeOf(answer)}</bdi>
              </h3>
              <p className="text-fg-muted">{t('recorded-by', { at: at(answer.recordedAt) })}</p>
              <p className="whitespace-pre-wrap wrap-anywhere">{answer.text}</p>
            </div>
          ))}
        </Section>
      )}
    </article>
  );
}
